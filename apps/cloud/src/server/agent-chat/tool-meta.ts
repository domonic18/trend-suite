import 'server-only'
import { AGENT_TOOL } from '@trend-suite/contracts'
import { clip } from '@/server/agent-runtime/runtime'
import { redactText, redactValue } from '@/server/observability/mask'
import { ARGS_SUMMARY_CLIP, RESULT_SUMMARY_MAX } from './limits'

/**
 * chat 车道的工具行教师口径摘要（迭代落库时随 tool_call 事件写）：
 * 参数紧凑化与结果摘录——短小可读，不甩原始 JSON。
 */

/** 工具行的紧凑参数摘要（原型 .ta：短小可读，不甩原始 JSON）。 */
export function compactArgs(name: string, args: Record<string, unknown> | undefined): string {
  const a = args ?? {}
  switch (name) {
    case AGENT_TOOL.revisePlan:
      return typeof a.feedback === 'string' && a.feedback ? `「${clip(a.feedback, ARGS_SUMMARY_CLIP.feedback)}」` : ''
    case AGENT_TOOL.applyTweak: {
      const op = a.op
      if (op && typeof op === 'object' && op !== null) {
        const kind = (op as Record<string, unknown>).op
        return typeof kind === 'string' ? `{${kind}}` : '{…}'
      }
      return ''
    }
    case AGENT_TOOL.askQuestion:
      return typeof a.text === 'string' && a.text ? `「${clip(a.text, ARGS_SUMMARY_CLIP.question)}」` : ''
    case AGENT_TOOL.todoWrite:
      return Array.isArray(a.items) ? `${a.items.length} 项` : ''
    case AGENT_TOOL.retrySection:
      return typeof a.sectionId === 'string' && a.sectionId ? `{${clip(a.sectionId, ARGS_SUMMARY_CLIP.sectionId)}}` : ''
    default: {
      // 外部 MCP 工具走默认分支：入参可能带凭据，摘录前先脱敏（教师可见面与事件表都不落明文）。
      const raw = JSON.stringify(redactValue(a) ?? {})
      if (raw === '{}') return ''
      return clip(raw, ARGS_SUMMARY_CLIP.raw)
    }
  }
}

/**
 * 工具结果的教师视角摘录：工具自己回的人话句子原样带（截断），原始 JSON 与
 * ERROR 前缀不进教师可见面——数据读取的结果体现在 Agent 的回复里，不甩给教师。
 */
export function resultSummaryOf(output: unknown): string | null {
  if (output instanceof Error) return redactText(clip(output.message, RESULT_SUMMARY_MAX))
  if (typeof output !== 'string') return null
  const trimmed = output.trim()
  if (/^ERROR:/.test(trimmed)) return redactText(clip(trimmed.replace(/^ERROR:/, ''), RESULT_SUMMARY_MAX))
  if (/^[\[{]/.test(trimmed)) return null
  return trimmed.length > 0 ? redactText(clip(trimmed, RESULT_SUMMARY_MAX)) : null
}
