import 'server-only'
import { AGENT_EVENT_KIND, type AgentNoteKind } from '@trend-suite/contracts'
import { insertEvent } from '@/server/agent-runtime/repo'
import { friendlyRunError } from './runError'

/**
 * 教师可见的失败 / 停止回执与服务端审计 note（引擎内外共用一份口径）：
 * 原始报错只进服务端日志，教师可见面一律人话（runError.ts）。
 */

/**
 * 错误的教师口径归一：原始报错（构造函数/code/stack/整段上游 JSON）只进服务端
 * 日志，教师可见面一律人话（runError.ts）。
 */
export function humanError(err: unknown): string {
  // `??` 挡不住空串 message（上游偶发抛空 message 的 Error，归一后是空括号）。
  const message = (err as Error)?.message?.trim() || `未知错误（${err instanceof Error ? err.name : typeof err}）`
  return friendlyRunError(message)
}

/** 停止说明的教师口径文案（run_ended.summary / 审计 note / 停止回执共用一份）。 */
export const STOPPED_SUMMARY = '你停止了本轮回复；已发送的消息不会丢，可以重新发起。'

/**
 * 停止回执（无轮次块的停止路径）：取消间隙 / 排队态取消没有 run_ended 可承载
 * 说明，note 又不进对话流渲染——合成一行 assistant 说明，别让停止没有回执。
 * stopAgentRun 的排队态取消也复用它（service 侧）。
 */
export async function stoppedReceipt(threadId: string): Promise<void> {
  await insertEvent(
    threadId,
    AGENT_EVENT_KIND.assistantMessage,
    { text: STOPPED_SUMMARY, sectionTitle: null },
  ).catch(() => undefined)
}

/** 系统留痕（引擎侧）：payload 与契约 note 事件对齐，写失败不拖垮本轮。 */
export async function note(
  threadId: string,
  noteKind: AgentNoteKind,
  text: string,
  level: 'info' | 'ok' | 'err',
  fields: { runId?: string | null } = {},
): Promise<void> {
  await insertEvent(
    threadId,
    AGENT_EVENT_KIND.note,
    {
      noteKind,
      text,
      level,
      sectionId: null,
      sectionTitle: null,
      retryable: false,
    },
    { runId: fields.runId ?? null },
  ).catch(() => undefined)
}
