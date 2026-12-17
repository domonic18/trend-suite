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
  normalizeLegacyToolSummary,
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
 *
 * 中立域：对话（agent-chat）、节级生产（production）、方案域（content/plans）
 * 共用的会话基础设施——线程与事件的写口在此单点，各域一律经这里读写；
 * chat 车道的水位线语义留在 agent-chat/repo.ts。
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
export const EVENT_COLUMNS = 'id, thread_id, seq, run_id, kind, payload, ai_run_id, created_at'

/** 算作「教师的话」的事件：user_message 是教师输入，answer 是教师点选的确认。 */
export const TEACHER_EVENT_PREDICATE = "kind IN ('user_message','answer')"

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

/** 单次拉取上限：防一次性拉爆（长线程由前端按窗口逐步展开）。 */
const EVENTS_PAGE_MAX = 500

/** cursor 之后的增量（首拉 cursor=0 即全量窗口）。 */
export function listEventsFrom(threadId: string, cursor: number, limit = EVENTS_PAGE_MAX): Promise<AgentEventRow[]> {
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

// ---------------------------------------------------------------- 轮次边界

/**
 * 未收口的轮次（有 run_started 无同 run_id 的 run_ended），按车道过滤：
 * sectionId 为空 = chat 轮，非空 = 节级生产轮。两车道共线程并行，崩溃补写
 * 各归各（chat 引擎只认领 chat 轮，生产 runner 只认领生产轮，互不误杀在途轮次）。
 */
export function openRunStarts(
  threadId: string,
  lane: 'chat' | 'section',
): Promise<{ run_id: string; seq: string; section_id: string | null }[]> {
  const lanePredicate = lane === 'chat' ? `e.payload->>'sectionId' IS NULL` : `e.payload->>'sectionId' IS NOT NULL`
  return query<{ run_id: string; seq: string; section_id: string | null }>(
    `SELECT e.run_id, e.seq, e.payload->>'sectionId' AS section_id FROM agent_events e
     WHERE e.thread_id = $1 AND e.kind = 'run_started' AND e.run_id IS NOT NULL
       AND ${lanePredicate}
       AND NOT EXISTS (
         SELECT 1 FROM agent_events x
         WHERE x.thread_id = e.thread_id AND x.kind = 'run_ended' AND x.run_id = e.run_id
       )`,
    [threadId],
  )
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
    return agentEventView.parse({ ...base, kind: row.kind, ...teacherPayloadOf(row) })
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

/**
 * 存量工具行的教师口径读侧归一（arch/05 §7 教师面与模型反馈分层）：写侧已改走
 * 短语，但旧事件的摘录还带着内部校验原文（:::board、断言名、merge="append"）——
 * 读取时按同一规则收敛。只认节级工具行（sectionTitle 非空）；chat 车道的工具行
 * 摘要有自己的口径，不动。
 */
function teacherPayloadOf(row: AgentEventRow): Record<string, unknown> {
  if (row.kind !== AGENT_EVENT_KIND.toolCall) return row.payload
  if (typeof row.payload.sectionTitle !== 'string') return row.payload
  const summary = normalizeLegacyToolSummary(
    typeof row.payload.resultSummary === 'string' ? row.payload.resultSummary : null,
    row.payload.ok !== false,
  )
  return summary === row.payload.resultSummary ? row.payload : { ...row.payload, resultSummary: summary }
}
