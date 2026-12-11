import 'server-only'
import { query, queryOne } from '@/server/lib/db'
import { AGENT_EVENT_KIND } from '@trend-suite/contracts'
import {
  EVENT_COLUMNS,
  TEACHER_EVENT_PREDICATE,
  findThreadById,
  insertEvent,
  openRunStarts,
  type AgentEventRow,
  type AgentThreadRow,
} from '@/server/agent-runtime/repo'

/**
 * 对话车道的水位线语义（arch/08 §2）：线程 / 事件 / 留痕的通用读写已下沉
 * agent-runtime（中立域，production / content 同用）；留在本域的只有
 * 「哪些事件算喂给下一轮模型的新话」这套 chat 车道语义。
 */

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

/**
 * 可喂给下一轮模型的事件：教师的话 + 系统留痕（note 是动作回报与节级事实，
 * 唤醒轮的模型据此向教师汇报结果）。
 */
const CONSUMABLE_EVENT_PREDICATE = "kind IN ('user_message','answer','note')"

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
