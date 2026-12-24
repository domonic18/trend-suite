import 'server-only'
import { createMiddleware } from 'langchain'
import { ToolMessage, type BaseMessage } from '@langchain/core/messages'
import { AGENT_TOOL_OPS } from '@trend-suite/contracts'
import { canonicalJson } from '@/server/lib/json'

/**
 * 重复调用护栏（arch/05 §7 第 4 关 / arch/08 §4.2）：模型卡死循环时会同工具、
 * 同参数连续调用，回执一模一样，每次都是真实的上游开销（查库 / 行情 / 外部 MCP）。
 * wrapToolCall 前先数消息历史尾部有多少个「同名 + 规范化参数相同」的连续调用——
 * 从 state 数、不靠中间件闭包计数：续跑 / 重启 / 多轮之间口径一致；期间出现
 * 别的调用或教师消息即断链。达到阈值后不再执行，直接回软错误文本引导换路。
 *
 * 只护栏读 / 检索类工具（AGENT_TOOL_OPS 为 read / search）：写类重交有各自的
 * 熔断与幂等语义，动作类（停止 / 确认 / 评审）不该被拦，未登记工具（外部 MCP、
 * 宿主注入）不拦。软错误不带 REJECTED / FATAL 前缀——不计熔断、不挂起。
 */

/** 连续相同调用达到此次数即拦截（保守：正常查证很少超过 2～3 次同参重调）。 */
export const REPEAT_GUARD_THRESHOLD = 8

export type RepeatGuardOptions = {
  threshold?: number
  /** 软错误文本（车道各自的 yaml 模板：production.repeatGuard / agent-chat.repeatGuard）。 */
  message: (tool: string, count: number) => string
}

/** 消息历史尾部的连续相同调用数（同工具 + 规范化参数相同；遇到别的调用或教师消息即停）。 */
export function consecutiveRepeatCount(messages: readonly BaseMessage[], tool: string, args: unknown): number {
  const key = `${tool}\n${canonicalJson(args)}`
  let count = 0
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!
    const type = message.getType()
    if (type === 'tool') continue
    const calls = (message as { tool_calls?: { name?: unknown; args?: unknown }[] }).tool_calls
    if (type !== 'ai' || !Array.isArray(calls) || calls.length === 0) break
    for (const call of calls) {
      if (typeof call?.name !== 'string' || `${call.name}\n${canonicalJson(call.args)}` !== key) return count
      count += 1
    }
  }
  return count
}

export function createRepeatGuardMiddleware(options: RepeatGuardOptions) {
  const threshold = options.threshold ?? REPEAT_GUARD_THRESHOLD
  return createMiddleware({
    name: 'RepeatGuardMiddleware',
    wrapToolCall: async (request, handler) => {
      const name = request.toolCall.name
      const op = AGENT_TOOL_OPS[name]
      if (op === 'read' || op === 'search') {
        const messages = (request.state as { messages?: BaseMessage[] }).messages ?? []
        const repeats = consecutiveRepeatCount(messages, name, request.toolCall.args)
        if (repeats + 1 >= threshold) {
          console.log(`[repeat-guard] 拦截重复调用：${name}（连续第 ${repeats + 1} 次，参数相同）`)
          return new ToolMessage({
            content: options.message(name, repeats + 1),
            tool_call_id: request.toolCall.id ?? '',
            name,
          })
        }
      }
      return handler(request)
    },
  })
}
