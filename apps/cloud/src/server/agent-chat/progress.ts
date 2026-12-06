import 'server-only'
import { queryOne } from '@/server/lib/db'
import type { AgentEventKind, AgentPhase } from '@trend-suite/contracts'
import { ensureCourseThread, insertMessage } from './repo'

/**
 * 制作进度入对话流（arch/08 §4）：节级生产引擎的节事实、停止/继续动作都以
 * event 角色写进 production 线程，替代旧的 production_events 表。
 * 线程不存在时以课程属主名义补建——教师打开制作台即能看到完整留痕。
 * 纪律不变：只记事实（节状态、控制动作），不记模型措辞；模型调用过程由
 * 节 Agent 逐迭代落 assistant 消息承载（arch/08 §6）。
 */

/** 系统事实入对话流；课程不存在（线程建不了）则静默跳过。extra 供服务端查询，契约读取时剥离。 */
export async function recordProgressEvent(
  courseId: string,
  phase: AgentPhase,
  event: {
    kind: AgentEventKind
    detail: string
    level?: 'info' | 'ok' | 'err'
    extra?: Record<string, unknown>
  },
): Promise<void> {
  const thread = await ensureCourseThread(courseId, phase)
  if (!thread) return
  await insertMessage(thread.id, 'event', {
    kind: event.kind,
    detail: event.detail,
    level: event.level ?? 'info',
    ...(event.extra ?? {}),
  })
}

type ProgressEventRow = { payload: Record<string, unknown>; created_at: Date }

/** 最近一条指定 kind 的 event 消息（停止点推导等状态判读用）。 */
export async function lastProgressEvent(
  courseId: string,
  phase: AgentPhase,
  kinds: AgentEventKind[],
): Promise<{ kind: string; payload: Record<string, unknown>; createdAt: Date } | null> {
  const row = await queryOne<ProgressEventRow & { kind: string }>(
    `SELECT m.payload->>'kind' AS kind, m.payload, m.created_at
       FROM agent_messages m
       JOIN agent_threads t ON t.id = m.thread_id
      WHERE t.course_id = $1 AND t.phase = $2 AND t.status = 'open' AND m.role = 'event'
        AND m.payload->>'kind' = ANY($3::text[])
      ORDER BY m.seq DESC LIMIT 1`,
    [courseId, phase, kinds],
  )
  if (!row) return null
  return { kind: row.kind, payload: row.payload, createdAt: row.created_at }
}
