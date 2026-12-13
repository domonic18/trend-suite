import 'server-only'
import { query } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { prepareToolTrace } from './mask'

/**
 * Agent 工具调用脱敏追踪写入（运营台需求 §7 R4）：
 * - 经双车道公共运行时 createIterationFlusher 单点调用，零业务侵入；
 * - 写入前强制脱敏并裁剪至 48KB 总预算；
 * - 每次写按 ~1/200 概率顺手清理超 30 天历史行；
 * - 任何数据库异常静默吞掉，绝不阻断对话或生产主流程。
 */

export type ToolTraceEntry = {
  callId: string
  toolName: string
  rawArgs: unknown
  rawResult: unknown
  ok: boolean
  latencyMs: number | null
  aiRunId: string | null
}

export type ToolTraceWriter = (entry: ToolTraceEntry) => Promise<void>

const RETENTION_DAYS = 30
const CLEANUP_PROBABILITY = 0.005

export async function cleanupExpiredToolTraces(retentionDays = RETENTION_DAYS): Promise<void> {
  await query(
    `DELETE FROM agent_tool_traces WHERE created_at < now() - ($1::int * interval '1 day')`,
    [retentionDays],
  )
}

export function traceWriterFor(anchor: {
  threadId: string
  runId: string
  courseId: string
  lane: 'chat' | 'section'
}): ToolTraceWriter {
  return async (entry) => {
    try {
      const prepared = prepareToolTrace(entry.rawArgs, entry.rawResult)
      await query(
        `INSERT INTO agent_tool_traces
           (id, thread_id, run_id, call_id, lane, tool_name, args, result, ok, latency_ms, truncated, ai_run_id, course_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13)`,
        [
          newId('toolTrace'),
          anchor.threadId,
          anchor.runId,
          entry.callId,
          anchor.lane,
          entry.toolName,
          JSON.stringify(prepared.args),
          prepared.result,
          entry.ok,
          entry.latencyMs,
          prepared.truncated,
          entry.aiRunId,
          anchor.courseId,
        ],
      )
      if (Math.random() < CLEANUP_PROBABILITY) {
        await cleanupExpiredToolTraces().catch(() => undefined)
      }
    } catch {
      // 诊断追踪为 best-effort，绝不影响主链路。
    }
  }
}
