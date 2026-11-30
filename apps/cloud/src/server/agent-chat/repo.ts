import 'server-only'
import type pg from 'pg'
import { query, queryOne, withTransaction } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { enqueueJob } from '@/server/pipeline/jobs/repo'
import { JOB_KIND } from '@/server/pipeline/jobs/kinds'
import {
  AGENT_EVENT_KIND,
  agentMessageView,
  clampAgentPayload,
  type AgentEventKind,
  type AgentMessageView,
  type AgentPhase,
} from '@trend-suite/contracts'

/**
 * Agent 会话线程与消息（arch/08 §2）：一门课至多一个 open 线程（部分唯一索引
 * 兜底并发），phase 是「当前阶段」这个可变属性；消息只追加，seq = 增量游标。
 * 唯一允许的更新是 question 的 answeredIndex 由答案处理器回写一次。
 */

export type AgentThreadRow = {
  id: string
  course_id: string
  phase: AgentPhase
  status: 'open' | 'closed'
  created_by: string
  created_at: Date
  updated_at: Date
}

export type AgentMessageRow = {
  id: string
  thread_id: string
  seq: string
  role: AgentMessageView['role']
  payload: Record<string, unknown>
  ai_run_id: string | null
  created_at: Date
}

const THREAD_COLUMNS = 'id, course_id, phase, status, created_by, created_at, updated_at'
const MESSAGE_COLUMNS = 'id, thread_id, seq, role, payload, ai_run_id, created_at'

/**
 * 「还没被消费」的窗口口径（唯一真相源）：水位线 = 线程内最后一条 assistant 的 seq，
 * 之后的消息才算「新话」。三处查询（引擎取新话、找待处理线程、判忙）此前各抄一份
 * SQL，改一处漏两处就会让线程要么被反复叫醒、要么迟迟不动。
 *
 * threadRef 传线程列的引用：$1（线程内查询）或 t.id（跨线程子查询）。
 */
const afterLastAssistant = (threadRef: string) =>
  `seq > COALESCE((SELECT MAX(seq) FROM agent_messages WHERE thread_id = ${threadRef} AND role = 'assistant'), 0)`

/** 算作「教师的话」的角色：user 是教师输入，answer 是教师点选的确认。 */
const TEACHER_ROLE_PREDICATE = "role IN ('user','answer')"

/** 可喂给下一轮模型的角色：教师的话 + 系统动作结果（event 是动作回报）。 */
const CONSUMABLE_ROLE_PREDICATE = "role IN ('user','answer','event')"

/**
 * 课程的唯一 open 线程（arch/08 §2）：一门课一条对话，phase 只是「当前阶段」这个
 * 可变属性——方案批准后翻成 production，对话历史不换线程。
 */
export function findOpenThread(courseId: string): Promise<AgentThreadRow | null> {
  return queryOne<AgentThreadRow>(
    `SELECT ${THREAD_COLUMNS} FROM agent_threads WHERE course_id = $1 AND status = 'open'`,
    [courseId],
  )
}

export function findThreadById(id: string): Promise<AgentThreadRow | null> {
  return queryOne<AgentThreadRow>(`SELECT ${THREAD_COLUMNS} FROM agent_threads WHERE id = $1`, [id])
}

/** 课程属主：worker 语境没有 actor，以属主名义建线程。 */
async function courseOwnerId(courseId: string): Promise<string | null> {
  const row = await queryOne<{ owner_id: string }>('SELECT owner_id FROM courses WHERE id = $1', [
    courseId,
  ])
  return row?.owner_id ?? null
}

/**
 * 取或建课程线程（worker 语境没有 actor，以课程属主名义建）。
 * 线程不存在时静默跳过（课程已删）。所有事件写入都走这里——线程解析只有一种口径。
 *
 * phase 只在**建线程时**用（这个线程从哪个阶段起步）；线程已存在时沿用它当前的
 * phase——一课一线程后，方案批准翻的是属性，不是换一条线程。
 */
export async function ensureCourseThread(
  courseId: string,
  phase: AgentPhase,
): Promise<AgentThreadRow | null> {
  const owner = await courseOwnerId(courseId)
  if (!owner) return null
  return ensureOpenThread(owner, courseId, phase)
}

/** 取或建 open 线程：并发下靠部分唯一索引兜底，撞了就重读既有线程。 */
export async function ensureOpenThread(
  userId: string,
  courseId: string,
  phase: AgentPhase,
): Promise<AgentThreadRow> {
  const existing = await findOpenThread(courseId)
  if (existing) return existing
  return withTransaction(async (client) => {
    await client.query(
      `INSERT INTO agent_threads (id, course_id, phase, status, created_by)
       VALUES ($1, $2, $3, 'open', $4)
       ON CONFLICT (course_id) WHERE status = 'open' DO NOTHING`,
      [newId('thread'), courseId, phase, userId],
    )
    const row = await client.query<AgentThreadRow>(
      `SELECT ${THREAD_COLUMNS} FROM agent_threads WHERE course_id = $1 AND status = 'open'`,
      [courseId],
    )
    return row.rows[0]!
  })
}

/**
 * 翻线程的阶段属性（方案批准 → production）。与批准同事务调用：
 * 一课一线程后，phase 决定引擎用哪套工具与提示词，翻晚了这一轮就用错阶段的口径。
 *
 * 传 tx 时走事务内的 client（与批准同事务：方案已批准但阶段还没翻，界面会短暂错乱）。
 */
export async function setThreadPhase(
  threadId: string,
  phase: AgentPhase,
  tx?: pg.PoolClient,
): Promise<void> {
  if (tx) {
    await tx.query(`UPDATE agent_threads SET phase = $2 WHERE id = $1`, [threadId, phase])
    return
  }
  await query(`UPDATE agent_threads SET phase = $2 WHERE id = $1`, [threadId, phase])
}

export async function insertMessage(
  threadId: string,
  role: AgentMessageView['role'],
  payload: Record<string, unknown>,
  aiRunId: string | null = null,
): Promise<AgentMessageRow> {
  // 写入即裁剪（契约上限的唯一执行点）：调用点不必各自记得截断，
  // 也不会出现「写进去了但读不出来」的超长消息。
  const clamped = clampAgentPayload(role, payload)
  const inserted = await query<AgentMessageRow>(
    `INSERT INTO agent_messages (id, thread_id, role, payload, ai_run_id)
     VALUES ($1, $2, $3, $4::jsonb, $5)
     RETURNING ${MESSAGE_COLUMNS}`,
    [newId('agentMessage'), threadId, role, JSON.stringify(clamped), aiRunId],
  )
  return inserted[0]!
}

/** cursor 之后的增量（首拉 cursor=0 即全量）；上限 500 条防一次性拉爆。 */
export function listMessagesFrom(threadId: string, cursor: number): Promise<AgentMessageRow[]> {
  return query<AgentMessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM agent_messages WHERE thread_id = $1 AND seq > $2
     ORDER BY seq ASC LIMIT 500`,
    [threadId, cursor],
  )
}

/**
 * 上一轮 agent 回复之后的用户侧输入（user / answer）与系统动作结果（event）：
 * 这些就是要喂给模型下一轮的「新话」。question/todo 不会出现在这个窗口里。
 */
export async function pendingInputMessages(threadId: string): Promise<AgentMessageRow[]> {
  return query<AgentMessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM agent_messages
     WHERE thread_id = $1 AND ${afterLastAssistant('$1')}
       AND ${CONSUMABLE_ROLE_PREDICATE}
     ORDER BY seq ASC`,
    [threadId],
  )
}

/**
 * 线程内尚未被回复消费的**教师输入**（seq 大于给定游标）：只算 user/answer——
 * 事件只是留痕，不算待处理输入（否则每条进度事件都会把线程叫醒）。
 */
export async function pendingTeacherMessages(
  threadId: string,
  afterSeq = 0,
): Promise<AgentMessageRow[]> {
  return query<AgentMessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM agent_messages
     WHERE thread_id = $1 AND seq > $2
       AND ${afterLastAssistant('$1')}
       AND ${TEACHER_ROLE_PREDICATE}
     ORDER BY seq ASC`,
    [threadId, afterSeq],
  )
}

/** 线程内最新一份未回答的确认卡（驱动 pendingQuestionId 与 answer 防过期）。 */
export function unansweredQuestion(threadId: string): Promise<AgentMessageRow | null> {
  return queryOne<AgentMessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM agent_messages
     WHERE thread_id = $1 AND role = 'question'
       AND (payload->'question'->>'answeredIndex') IS NULL
     ORDER BY seq DESC LIMIT 1`,
    [threadId],
  )
}

/**
 * 线程内最新一条模型中断卡（source='agent'，无论是否已答）——引擎 resume 时
 * 定位挂起 interrupt 的对应消息与其后新输入。存量线程无 source 行 → null。
 */
export function latestAgentQuestion(threadId: string): Promise<AgentMessageRow | null> {
  return queryOne<AgentMessageRow>(
    `SELECT ${MESSAGE_COLUMNS} FROM agent_messages
     WHERE thread_id = $1 AND role = 'question' AND payload->>'source' = 'agent'
     ORDER BY seq DESC LIMIT 1`,
    [threadId],
  )
}

/** 回写 answeredIndex：只允许一次（已回答的确认卡拒绝重复回答）。 */
export async function writebackAnsweredIndex(messageId: string, optionIndex: number): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `UPDATE agent_messages
     SET payload = jsonb_set(payload, '{question,answeredIndex}', to_jsonb($2::int))
     WHERE id = $1 AND role = 'question'
       AND (payload->'question'->>'answeredIndex') IS NULL
     RETURNING id`,
    [messageId, optionIndex],
  )
  return rows.length > 0
}

/**
 * 本线程是否有在途 agent_chat 任务（arch/08 §3，线程级 typing 态）：
 * 任务归属线程（thread_id 列），在途且命中本线程即视为忙；
 * 任务还在队列但本线程已有待处理输入（即将被认领）也算忙。
 */
export async function hasBusyAgentJob(threadId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    `SELECT j.id FROM pipeline_jobs j
     JOIN agent_threads t ON t.course_id = j.course_id
     WHERE t.id = $1 AND j.kind = $2 AND j.status IN ('queued','running')
       AND (
         j.thread_id = $1
         OR (j.status = 'queued' AND EXISTS (
           SELECT 1 FROM agent_messages m
           WHERE m.thread_id = t.id AND ${afterLastAssistant('t.id')} AND ${TEACHER_ROLE_PREDICATE}
         ))
       )
     LIMIT 1`,
    [threadId, JOB_KIND.agentChat],
  )
  return row !== null
}

/** 本课程有待处理输入（上一条 assistant 之后的 user/answer）的 open 线程。 */
export async function findPendingThread(courseId: string): Promise<AgentThreadRow | null> {
  const rows = await query<{ id: string }>(
    `SELECT t.id FROM agent_threads t
     WHERE t.course_id = $1 AND t.status = 'open'
       AND EXISTS (
         SELECT 1 FROM agent_messages m
         WHERE m.thread_id = t.id AND ${afterLastAssistant('t.id')} AND ${TEACHER_ROLE_PREDICATE}
       )
     ORDER BY t.updated_at DESC LIMIT 1`,
    [courseId],
  )
  if (rows.length === 0) return null
  return findThreadById(rows[0]!.id)
}

/**
 * 线程里有没有教师说的话（不限时间窗）：决定一条事件值不值得唤醒 Agent。
 */
export async function hasTeacherMessage(threadId: string): Promise<boolean> {
  const row = await queryOne<{ has_teacher: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM agent_messages WHERE thread_id = $1 AND role IN ('user','answer')
     ) AS has_teacher`,
    [threadId],
  )
  return row?.has_teacher ?? false
}

/**
 * 课程级系统事件入对话流（起草完成/失败等由其它域回报）；课程不存在则静默跳过。
 *
 * 线程解析走 ensureCourseThread（取或建）——与 progress.ts 的写入同一种口径：
 * 此前这里只找既有 open 线程，找不到就把事件丢了；worker 侧却会建线程，
 * 两条写入路径对「线程不存在」的处置相反，同一件事会有两种结果。
 *
 * wake = true 时额外入队一次 agent_chat 任务并点名该线程：引擎接手后由 Agent
 * 把结果讲给教师（方案就绪后的批准确认卡也由这一轮补发）——只落事件不唤醒，
 * 事件就只是聊天记录里的一个角标。
 */
export async function recordSystemEvent(
  courseId: string,
  phase: AgentPhase,
  kind: AgentEventKind,
  detail: string,
  level: 'info' | 'ok' | 'err',
  options: { wake?: boolean } = {},
): Promise<void> {
  // 唤醒只对「本来就存在的会话」有意义：空线程叫醒 Agent 只会得到一句无来由的回复。
  const thread = await ensureCourseThread(courseId, phase)
  if (!thread) return
  await insertMessage(thread.id, 'event', { kind, detail, level })
  if (!options.wake) return
  // 唤醒有前提：线程里得已经有教师说的话。空壳线程（只有系统事件）叫醒 Agent
  // 只会得到一句无来由的回复——起草流程自建的线程正是这种。
  if (!(await hasTeacherMessage(thread.id))) return
  // 任务归属线程（thread_id 列）：入队即点名，不再事后改 step 列。
  await enqueueJob({ courseId, kind: JOB_KIND.agentChat, origin: 'agent', threadId: thread.id })
}

// ---------------------------------------------------------------- 视图映射

/**
 * 行 → 视图。单条坏数据（结构损坏、存量超上限）降级成兜底 event：一行脏数据
 * 不该让整段对话读不出来——以前 parse 直接抛，整帧 SSE 都崩。
 */
export function toMessageView(row: AgentMessageRow): AgentMessageView {
  const seq = Number(row.seq)
  const base = {
    id: row.id,
    threadId: row.thread_id,
    seq: Number.isInteger(seq) && seq >= 1 ? seq : 1,
    createdAt: row.created_at.toISOString(),
    aiRunId: row.ai_run_id,
  }
  try {
    return agentMessageView.parse({ ...base, role: row.role, ...row.payload })
  } catch {
    return {
      ...base,
      role: 'event',
      kind: AGENT_EVENT_KIND.messageUnreadable,
      detail: `一条${row.role}消息无法解析（内容超出契约上限或结构损坏），已跳过。`,
      level: 'err',
    }
  }
}
