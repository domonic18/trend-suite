import 'server-only'
import type { BaseMessage } from '@langchain/core/messages'

/**
 * 双车道共用的上下文预算与分组（arch/05 §6 节级投影、arch/08 §4 对话压缩）：
 * 历史消息的 token 预算按窗口留余量后夹逼；消息按「AI + 其全部工具回执」成组，
 * 任何切分都不拆 tool_call 对（孤立的 ToolMessage 会让模型接口直接报错）。
 */

export const MIN_HISTORY_TOKENS = 6_000
export const MAX_HISTORY_TOKENS = 24_000

/**
 * 历史消息的 token 预算：窗口留给「系统提示词 + 本轮工具定义 + 1/3 窗口余量 +
 * 输出预留」后取 6k~24k 夹逼——历史可无限变长而单次请求有界。
 */
export function historyBudget(window: number, systemTokens: number, toolTokens: number, outputReserve: number): number {
  const reserved =
    Math.max(window / 3, systemTokens + toolTokens + Math.min(16_384, window / 4)) + outputReserve
  const available = window - reserved
  return Math.max(MIN_HISTORY_TOKENS, Math.min(MAX_HISTORY_TOKENS, Math.floor(available)))
}

/** 把消息切成组：AI 消息与其后匹配的工具回执成组（不拆 tool_call 对）；其余单条成组。 */
export function splitToolGroups(messages: readonly BaseMessage[]): BaseMessage[][] {
  const groups: BaseMessage[][] = []
  let current: BaseMessage[] | null = null
  let expectedToolIds = new Set<string>()
  for (const message of messages) {
    const raw = message as unknown as { tool_calls?: { id?: unknown }[]; tool_call_id?: unknown }
    if (message.getType() === 'ai') {
      current = [message]
      groups.push(current)
      expectedToolIds = new Set(
        (Array.isArray(raw.tool_calls) ? raw.tool_calls : [])
          .map((call) => call?.id)
          .filter((id): id is string => typeof id === 'string'),
      )
      continue
    }
    const toolCallId = typeof raw.tool_call_id === 'string' ? raw.tool_call_id : ''
    if (message.getType() === 'tool' && current && (expectedToolIds.size === 0 || expectedToolIds.has(toolCallId))) {
      current.push(message)
      continue
    }
    current = null
    expectedToolIds = new Set()
    groups.push([message])
  }
  return groups
}
