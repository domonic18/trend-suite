import 'server-only'
import type pg from 'pg'
import { query, queryOne, withTransaction } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { enqueueJob } from '@/server/pipeline/jobs/repo'
import { JOB_KIND } from '@/server/pipeline/jobs/kinds'
import {
  AGENT_EVENT_KIND,
  agentEventView,
  clampAgentPayload,
  type AgentEventKind,
  type AgentEventView,
  type AgentNoteKind,
  type AgentPhase,
} from '@trend-suite/contracts'

/**
 * Agent 会话线程与事件（arch/08 §2）：一门课至多一个 open 线程（部分唯一索引
 * 兜底并发），phase 是「当前阶段」这个可变属性。
 *
 * agent_events 是消息流的唯一真相源——追加式事件日志，只追加不更新：
 * user_message / assistant_message / run_started / run_ended / plan / plan_item /
 * thinking / tool_call / ask / answer / note。界面由 fold(events) ⊕ live 推导，
 * 不从队列表 / live 行 / 消息表 / 节运行列拼装。旧 agent_messages 停写保留。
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

export type AgentEventRow = {
  id: string
  thread_id: string
  seq: string
  run_id: string | null
  kind: string
  payload: Record<string, unknown>
  ai_run_id: string | null
  created_at: Date
}

const THREAD_COLUMNS = 'id, course_id, phase, status, created_by, created_at, updated_at'
const EVENT_COLUMNS = 'id, thread_id, seq, run_id, kind, payload, ai_run_id, created_at'

/**
 * 「还没被消费」的水位线（唯一真相源）：线程内最后一条 **chat 轮**的
 * run_started 之后的消息才算「新话」——轮次起跑即推进水位（run_started 之前的
 * 输入都已被该轮消费，哪怕这一轮空回复，同一段输入也不会被反复喂给模型）。
 * 节级生产轮（payload.sectionId 非空）不推进水位：它不消费教师输入。
 *
 * threadRef 传线程列的引用：$1（线程内查询）或 t.id（跨线程子查询）。
 */
const afterLastRunStart = (threadRef: string) =>
  `seq > COALESCE((SELECT MAX(seq) FROM agent_events WHERE thread_id = ${threadRef} AND kind = 'run_started' AND payload->>'sectionId' IS NULL), 0)`

/** 算作「教师的话」的事件：user_message 是教师输入，answer 是教师点选的确认。 */
const TEACHER_EVENT_PREDICATE = "kind IN ('user_message','answer')"

/**
 * 可喂给下一轮模型的事件：教师的话 + 系统留痕（note 是动作回报与节级事实，
 * 唤醒轮的模型据此向教师汇报结果）。
 */
const CONSUMABLE_EVENT_PREDICATE = "kind IN ('user_message','answer','note')"

// ---------------------------------------------------------------- 线程

/**
 * 课程的唯一 open 线程（arch/08 §2）：一门课一条对话，phase 只是「当前阶段」
 * 这个可变属性——方案批准后翻成 production，对话历史不换线程。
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
 * 线程不存在时返回 null（课程已删）。所有事件写入都走这里——线程解析只有一种口径。
 * phase 只在**建线程时**用；线程已存在时沿用它当前的 phase。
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

// ---------------------------------------------------------------- 事件读写

/**
 * 事件写入（唯一入口）：追加式，只插入不更新；写入即裁剪（契约上限的唯一
 * 执行点），不会出现「写进去了但读不出来」的超长事件。
 *
 * 同时是事件广播的唯一点（统一事件后端，arch/08 §3）：同语句 pg_notify 广播
 * thread_id——与行写入原子求值，NOTIFY 事务提交后才投递，与行可见性天然
 * 一致（唤醒后的快照必然读得到这一行）。worker/web 双进程的跨进程到达由
 * activity.ts 的 LISTEN 桥承接。
 */
export async function insertEvent(
  threadId: string,
  kind: AgentEventKind,
  payload: Record<string, unknown>,
  options: { runId?: string | null; aiRunId?: string | null } = {},
): Promise<AgentEventRow> {
  const clamped = clampAgentPayload(kind, payload)
  const inserted = await query<AgentEventRow>(
    `INSERT INTO agent_events (id, thread_id, run_id, kind, payload, ai_run_id)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     RETURNING ${EVENT_COLUMNS}, pg_notify('agent_events', thread_id) AS _notify`,
    [newId('agentEvent'), threadId, options.runId ?? null, kind, JSON.stringify(clamped), options.aiRunId ?? null],
  )
  return inserted[0]!
}

/** cursor 之后的增量（首拉 cursor=0 即全量窗口）；上限 500 条防一次性拉爆。 */
export function listEventsFrom(threadId: string, cursor: number, limit = 500): Promise<AgentEventRow[]> {
  return query<AgentEventRow>(
    `SELECT ${EVENT_COLUMNS} FROM agent_events WHERE thread_id = $1 AND seq > $2
     ORDER BY seq ASC LIMIT $3`,
    [threadId, cursor, limit],
  )
}

export function findEventById(id: string): Promise<AgentEventRow | null> {
  return queryOne<AgentEventRow>(`SELECT ${EVENT_COLUMNS} FROM agent_events WHERE id = $1`, [id])
}

/** seq 之后的事件（中断续跑路径组装 respond 文本用）。 */
export function listEventsAfter(threadId: string, seq: number): Promise<AgentEventRow[]> {
  return query<AgentEventRow>(
    `SELECT ${EVENT_COLUMNS} FROM agent_events WHERE thread_id = $1 AND seq > $2 ORDER BY seq ASC`,
    [threadId, seq],
  )
}

/**
 * 上一轮之后的新输入（user / answer / note）：这些就是要喂给模型下一轮的「新话」。
 * ask / plan / thinking / tool_call 不会出现在这个窗口里（它们是过程，不是输入）。
 */
export function pendingInputEvents(threadId: string): Promise<AgentEventRow[]> {
  return query<AgentEventRow>(
    `SELECT ${EVENT_COLUMNS} FROM agent_events
     WHERE thread_id = $1 AND ${afterLastRunStart('$1')}
       AND ${CONSUMABLE_EVENT_PREDICATE}
     ORDER BY seq ASC`,
    [threadId],
  )
}

/**
 * 线程内尚未被消费的**教师输入**：只算 user_message / answer——note 只是留痕，
 * 不算待处理输入（否则每条制作进度留痕都会把线程叫醒）。
 */
export function pendingTeacherEvents(threadId: string): Promise<AgentEventRow[]> {
  return query<AgentEventRow>(
    `SELECT ${EVENT_COLUMNS} FROM agent_events
     WHERE thread_id = $1 AND ${afterLastRunStart('$1')}
       AND ${TEACHER_EVENT_PREDICATE}
     ORDER BY seq ASC`,
    [threadId],
  )
}

/** 该 ask 是否已被回答（answer 事件按 askId 配对；唯一索引保证恰好一次）。 */
export async function askAnswered(threadId: string, askId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    `SELECT id FROM agent_events WHERE thread_id = $1 AND kind = 'answer' AND payload->>'askId' = $2 LIMIT 1`,
    [threadId, askId],
  )
  return row !== null
}

/** 线程内最新一份未回答的确认卡（驱动 pendingAskId 与 answer 防过期）。 */
export function latestUnansweredAsk(threadId: string): Promise<AgentEventRow | null> {
  return queryOne<AgentEventRow>(
    `SELECT ${EVENT_COLUMNS} FROM agent_events e
     WHERE e.thread_id = $1 AND e.kind = 'ask'
       AND NOT EXISTS (
         SELECT 1 FROM agent_events a
         WHERE a.thread_id = e.thread_id AND a.kind = 'answer' AND a.payload->>'askId' = e.id
       )
     ORDER BY e.seq DESC LIMIT 1`,
    [threadId],
  )
}

/** 线程内最新一条确认卡（不限来源，审阅卡防重发用）。 */
export function latestAsk(threadId: string): Promise<AgentEventRow | null> {
  return queryOne<AgentEventRow>(
    `SELECT ${EVENT_COLUMNS} FROM agent_events
     WHERE thread_id = $1 AND kind = 'ask'
     ORDER BY seq DESC LIMIT 1`,
    [threadId],
  )
}

// ---------------------------------------------------------------- 轮次边界

/**
 * 未收口的轮次（有 run_started 无同 run_id 的 run_ended），按车道过滤：
 * sectionId 为空 = chat 轮，非空 = 节级生产轮。两车道共线程并行，崩溃补写
 * 各归各（chat 引擎只认领 chat 轮，生产 runner 只认领生产轮，互不误杀在途轮次）。
 */
export function openRunStarts(threadId: string, lane: 'chat' | 'section'): Promise<{ run_id: string; seq: string }[]> {
  const lanePredicate = lane === 'chat' ? `e.payload->>'sectionId' IS NULL` : `e.payload->>'sectionId' IS NOT NULL`
  return query<{ run_id: string; seq: string }>(
    `SELECT e.run_id, e.seq FROM agent_events e
     WHERE e.thread_id = $1 AND e.kind = 'run_started' AND e.run_id IS NOT NULL
       AND ${lanePredicate}
       AND NOT EXISTS (
         SELECT 1 FROM agent_events x
         WHERE x.thread_id = e.thread_id AND x.kind = 'run_ended' AND x.run_id = e.run_id
       )`,
    [threadId],
  )
}

/**
 * 崩溃重认领（chat 车道，arch/08 §1 不变量 2）：给失联轮补写 run_ended{interrupted}
 * ——worker 崩溃 = 轮次没有收口，界面据此转「已中断」，不存在心跳剧场。
 *
 * 同时返回被失联轮「消费掉却没得到回复」的输入：上一条 chat 轮起跑之后、失联轮
 * 起跑之前的事件（水位在起跑时已推进，不捞回来教师的话就石沉大海）。调用方把它们
 * 并进首轮回合的输入重喂。
 */
export async function reclaimStaleChatRuns(threadId: string): Promise<AgentEventRow[]> {
  const stale = await openRunStarts(threadId, 'chat')
  if (stale.length === 0) return []
  for (const row of stale) {
    await insertEvent(
      threadId,
      AGENT_EVENT_KIND.runEnded,
      { outcome: 'interrupted', summary: '这轮回复因服务重启而中断，可以重新发起。' },
      { runId: row.run_id },
    ).catch(() => undefined)
  }
  const earliest = Math.min(...stale.map((row) => Number(row.seq)))
  const latest = Math.max(...stale.map((row) => Number(row.seq)))
  const prev = await queryOne<{ seq: string | null }>(
    `SELECT MAX(seq) AS seq FROM agent_events
     WHERE thread_id = $1 AND kind = 'run_started' AND payload->>'sectionId' IS NULL AND seq < $2`,
    [threadId, earliest],
  )
  const fromSeq = Number(prev?.seq ?? 0)
  return query<AgentEventRow>(
    `SELECT ${EVENT_COLUMNS} FROM agent_events
     WHERE thread_id = $1 AND seq > $2 AND seq <= $3 AND ${CONSUMABLE_EVENT_PREDICATE}
     ORDER BY seq ASC`,
    [threadId, fromSeq, latest],
  )
}

/** 线程是否有未收口的轮次（活性判据的事件半边：live 新鲜度是另一半）。 */
export async function hasOpenRun(threadId: string): Promise<boolean> {
  const row = await queryOne<{ run_id: string }>(
    `SELECT e.run_id FROM agent_events e
     WHERE e.thread_id = $1 AND e.kind = 'run_started' AND e.run_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM agent_events x
         WHERE x.thread_id = e.thread_id AND x.kind = 'run_ended' AND x.run_id = e.run_id
       )
     LIMIT 1`,
    [threadId],
  )
  return row !== null
}

// ---------------------------------------------------------------- 系统留痕

/** note 事件的统一写入点（内部）：payload 形状与契约 agentEventView.note 对齐。 */
async function insertNote(
  threadId: string,
  noteKind: AgentNoteKind,
  text: string,
  level: 'info' | 'ok' | 'err',
  fields: {
    runId?: string | null
    sectionId?: string | null
    sectionTitle?: string | null
    retryable?: boolean
  } = {},
): Promise<void> {
  await insertEvent(
    threadId,
    AGENT_EVENT_KIND.note,
    {
      noteKind,
      text,
      level,
      sectionId: fields.sectionId ?? null,
      sectionTitle: fields.sectionTitle ?? null,
      retryable: fields.retryable ?? false,
    },
    { runId: fields.runId ?? null },
  )
}

/**
 * 课程级系统事实入对话流（起草完成/失败、节状态、控制动作等由各域回报）；
 * 课程不存在（线程建不了）则静默跳过。
 *
 * wake = true 时额外入队一次 agent_chat 任务并点名该线程：引擎接手后把结果
 * 讲给教师（方案就绪后的批准确认卡也由这一轮补发）——只落事件不唤醒，
 * 事件就只是聊天记录里的一行留痕。
 */
export async function recordSystemEvent(
  courseId: string,
  phase: AgentPhase,
  noteKind: AgentNoteKind,
  text: string,
  level: 'info' | 'ok' | 'err',
  options: {
    wake?: boolean
    runId?: string | null
    sectionId?: string | null
    sectionTitle?: string | null
    retryable?: boolean
  } = {},
): Promise<void> {
  // 唤醒只对「本来就存在的会话」有意义：空线程叫醒 Agent 只会得到一句无来由的回复。
  const thread = options.wake
    ? await findOpenThread(courseId)
    : await ensureCourseThread(courseId, phase)
  if (!thread) return
  await insertNote(thread.id, noteKind, text, level, options)
  if (!options.wake) return
  // 唤醒前提：线程里得已经有教师说的话。空壳线程（只有系统事件）叫醒 Agent
  // 只会得到一句无来由的回复——起草流程自建的线程正是这种。
  if (!(await hasTeacherMessage(thread.id))) return
  // 大纲未经教师确认时不唤醒（方案期）：教师还在单列大纲页、看不到对话，
  // 叫醒模型只会对着系统留痕自说自话，甚至自拟一张教师看不到的确认卡。
  // 起草结果本来就在大纲页呈现；教师点「确认大纲」即直接批准进入制作。
  if (phase === 'plan' && !(await coursePlanAcked(courseId))) return
  await enqueueJob({ courseId, kind: JOB_KIND.agentChat, origin: 'agent', threadId: thread.id })
}

/** 课程的大纲确认位（courses.plan_ack_at）：确认后才有 Agent 对话界面。 */
export async function coursePlanAcked(courseId: string): Promise<boolean> {
  const row = await queryOne<{ acked: boolean }>(
    `SELECT plan_ack_at IS NOT NULL AS acked FROM courses WHERE id = $1`,
    [courseId],
  )
  return row?.acked ?? false
}

/**
 * 线程里有没有教师说的话（不限时间窗）：决定一条事件值不值得唤醒 Agent。
 */
export async function hasTeacherMessage(threadId: string): Promise<boolean> {
  const row = await queryOne<{ has_teacher: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM agent_events WHERE thread_id = $1 AND ${TEACHER_EVENT_PREDICATE}
     ) AS has_teacher`,
    [threadId],
  )
  return row?.has_teacher ?? false
}

/** 本课程有未消费教师输入（上一轮之后的 user/answer）的 open 线程。 */
export async function findPendingThread(courseId: string): Promise<AgentThreadRow | null> {
  const rows = await query<{ id: string }>(
    `SELECT t.id FROM agent_threads t
     WHERE t.course_id = $1 AND t.status = 'open'
       AND EXISTS (
         SELECT 1 FROM agent_events e
         WHERE e.thread_id = t.id AND ${afterLastRunStart('t.id')}
           AND e.kind IN ('user_message','answer')
       )
     ORDER BY t.updated_at DESC LIMIT 1`,
    [courseId],
  )
  if (rows.length === 0) return null
  return findThreadById(rows[0]!.id)
}

// ---------------------------------------------------------------- 视图映射

/**
 * 行 → 视图。单条坏数据（未登记 kind、结构损坏、存量超上限）降级成兜底留痕行：
 * 一行脏数据不该让整段对话读不出来。
 */
export function toEventView(row: AgentEventRow): AgentEventView {
  const seq = Number(row.seq)
  const base = {
    id: row.id,
    threadId: row.thread_id,
    seq: Number.isInteger(seq) && seq >= 1 ? seq : 1,
    runId: row.run_id,
    createdAt: row.created_at.toISOString(),
    aiRunId: row.ai_run_id,
  }
  try {
    return agentEventView.parse({ ...base, kind: row.kind, ...row.payload })
  } catch {
    return {
      ...base,
      kind: AGENT_EVENT_KIND.note,
      noteKind: null,
      text: '一条事件无法解析（内容超出契约上限或结构损坏），已跳过。',
      level: 'err',
      sectionId: null,
      sectionTitle: null,
      retryable: false,
    }
  }
}
