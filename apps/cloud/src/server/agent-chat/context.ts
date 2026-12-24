import 'server-only'
import { randomUUID } from 'node:crypto'
import { createMiddleware } from 'langchain'
import { HumanMessage, RemoveMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages'
import { REMOVE_ALL_MESSAGES } from '@langchain/langgraph'
import { promptText } from '@/server/prompts/catalog'
import { getEnv } from '@/env'
import { contentText, estimate, estimateMessages } from '@/server/agent-runtime/tokens'
import { historyBudget, splitToolGroups } from '@/server/agent-runtime/context-budget'
import { CHAT_MAX_TOKENS } from './limits'

/**
 * 上下文压缩（arch/08 §4）：会话的 checkpointer 状态只增不减——教师多轮对话 +
 * 工具往返 + 制作期几十条进度事件，迟早撑爆模型窗口（表现为回复变慢、被截断、
 * 工具调用开始丢参数）。
 *
 * 触发是双口径：状态里的消息**条数**超阈值，或**估算 token** 超预算（预算口径与
 * 节级共用 agent-runtime/context-budget：按窗口留系统提示词 / 工具定义 / 输出余量后
 * 夹逼）——单条巨型工具回执（整份方案 JSON、长素材转写）条数不多也会撑爆，只看
 * 条数拦不住。压法：只留最近若干条（按「AI + 其工具回执」成组对齐，不拆对），丢掉
 * 的部分换成一段**确定性摘要**（教师此前的指示 + 工具轨迹 + 此前结论）；摘要 +
 * 保留段仍超预算就继续从保留段头部整组丢，只剩最新一组还超就把它里面的超长回执
 * 首尾摘录写回（对话车道压的是持久化状态，完整回执不保留——与节级「只投影不写回」
 * 的口径相反，因为这里的目的是让状态本身不再增长）。不额外调模型：压缩本身不该
 * 再花一次模型调用，摘要失真由教师重述兜底。
 *
 * 落地：langchain 的 beforeModel 中间件在**状态更新**里写
 * `RemoveMessage(REMOVE_ALL_MESSAGES)` + 摘要 + 保留段，由状态 reducer 一次
 * 换掉整段历史并落进 checkpointer。中间件与 deepagents 内置的 SummarizationMiddleware
 * **同名即替换**：内置那套只改本次请求，还把历史转存进 backend 文件（StateBackend
 * 的文件也在 checkpoint 里），反而让状态更大。
 */

/** 触发压缩的消息条数（checkpointer 状态里的条数）。 */
export const CONTEXT_TRIGGER_MESSAGES = 60
/** 压缩后保留的最近消息条数（按组对齐，实际可略多）。 */
export const CONTEXT_KEEP_MESSAGES = 24
/** 摘要里保留的教师指示条数（目标与目录常在最前面，不能整段丢）。 */
export const CONTEXT_DIGEST_TEACHER_MESSAGES = 8
/** 摘要里教师指示与结论各自的截断长度。 */
const DIGEST_TEXT_MAX = 220
/** 保留段里单条工具回执的字符上限：超过就首尾摘录写回状态。 */
export const CONTEXT_RECEIPT_MAX_CHARS = 4_000
const RECEIPT_HEAD_RATIO = 0.6
const RECEIPT_TAIL_RATIO = 0.25
const ID_PATTERN = /[a-z]{2,6}_[a-z0-9]{4,}/g

export type CompactionPlan = {
  /** 要丢掉的消息（按状态里的原顺序）。 */
  drop: BaseMessage[]
  /** 保留的消息（最近若干条；超长回执可能已换成摘录副本）。 */
  keep: BaseMessage[]
  /** 丢掉部分的摘要（写回状态，作为一条 human 消息）；没有可丢的为 null。 */
  digest: string | null
  /** 压缩前全部消息的估算 token。 */
  previousTokens: number
  /** 压缩后（摘要 + 保留段）的估算 token。 */
  estimatedTokens: number
}

export type CompactionOptions = {
  /** 历史消息的 token 预算（中间件按窗口算好传入；缺省用默认窗口的预算）。 */
  budget?: number
}

/** 引擎注入的固定尾巴（每轮输入都带这句，摘要里不要）——与 turn.ts 渲染同源（agent-chat.yaml pending.tail）。 */
const PENDING_TAIL = new RegExp(
  `\\n\\n${promptText('agent-chat.pending.tail').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`,
)

/** 教师输入的正文（去掉引擎的固定尾巴）。 */
function teacherTextOf(message: BaseMessage): string {
  const content: unknown = message.content
  const raw =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content
            .map((part) => (typeof part === 'string' ? part : ((part as { text?: string }).text ?? '')))
            .join('')
        : ''
  return raw.replace(PENDING_TAIL, '').trim()
}

/** 工具名轨迹（丢掉部分里调过哪些工具、各几次）。 */
function toolTallyOf(messages: BaseMessage[]): Map<string, number> {
  const tally = new Map<string, number>()
  for (const message of messages) {
    const calls = (message as { tool_calls?: { name?: string }[] }).tool_calls ?? []
    for (const call of calls) {
      const name = call.name ?? 'unknown'
      tally.set(name, (tally.get(name) ?? 0) + 1)
    }
  }
  return tally
}

/**
 * 丢掉部分的摘要：教师此前的指示（最旧的也留几条）+ 工具轨迹 + 此前结论。
 * 纯函数，便于单测。
 */
export function digestOf(dropped: BaseMessage[]): string {
  const teachers = dropped
    .filter((message) => message.getType() === 'human')
    .map((message) => teacherTextOf(message))
    .filter((text) => text.length > 0)
  const keepTeachers = teachers.slice(0, CONTEXT_DIGEST_TEACHER_MESSAGES)
  const tally = toolTallyOf(dropped)
  const tools = [...tally.entries()].map(([name, count]) => `${name}×${count}`).join('、')
  const lastReply = [...dropped]
    .reverse()
    .find((message) => message.getType() === 'ai')
  const conclusion = lastReply ? teacherTextOf(lastReply) : ''

  const lines = [`（此前 ${dropped.length} 条对话已压缩，仅保留要点）`]
  if (keepTeachers.length > 0) {
    lines.push('教师此前的指示：')
    keepTeachers.forEach((text, index) => {
      lines.push(`${index + 1}. ${text.length > DIGEST_TEXT_MAX ? `${text.slice(0, DIGEST_TEXT_MAX - 1)}…` : text}`)
    })
    if (teachers.length > keepTeachers.length) {
      lines.push(`（另有 ${teachers.length - keepTeachers.length} 条更早的指示已省略）`)
    }
  }
  if (tools) lines.push(`工具轨迹：${tools}`)
  if (conclusion) {
    lines.push(
      `此前结论：${conclusion.length > DIGEST_TEXT_MAX ? `${conclusion.slice(0, DIGEST_TEXT_MAX - 1)}…` : conclusion}`,
    )
  }
  return lines.join('\n')
}

/**
 * 保留段的起点：不能把 AI 的工具调用与它的结果拆到两段——留下孤立的
 * ToolMessage，模型接口会直接报错。
 * 保留段开头是工具结果时，往前找它对应的 AI 消息（两段都不留）；找不到就
 * 把这一串工具结果整段丢掉。
 */
function safeCutoff(messages: BaseMessage[], cutoff: number): number {
  if (cutoff >= messages.length || messages[cutoff]?.getType() !== 'tool') return cutoff
  let end = cutoff
  const toolCallIds = new Set<string>()
  while (end < messages.length && messages[end]?.getType() === 'tool') {
    const id = (messages[end] as { tool_call_id?: string }).tool_call_id
    if (id) toolCallIds.add(id)
    end++
  }
  for (let index = cutoff - 1; index >= 0; index--) {
    const message = messages[index]
    if (!message || message.getType() !== 'ai') continue
    const calls = (message as { tool_calls?: { id?: string }[] }).tool_calls ?? []
    if (calls.some((call) => call.id && toolCallIds.has(call.id))) return index
  }
  return end
}

function toolNameOf(message: BaseMessage, namesByCallId: ReadonlyMap<string, string>): string {
  const raw = message as { name?: unknown; tool_call_id?: unknown }
  const callId = typeof raw.tool_call_id === 'string' ? raw.tool_call_id : ''
  return (
    namesByCallId.get(callId) ??
    (typeof raw.name === 'string' && raw.name && raw.name !== callId ? raw.name : '工具')
  )
}

/** 超长回执首尾摘录（关键 id 保留；模板与节级投影共用 production.section.excerpt）。 */
function excerptOf(tool: string, text: string, maxChars: number): string {
  const headChars = Math.floor(maxChars * RECEIPT_HEAD_RATIO)
  const tailChars = Math.floor(maxChars * RECEIPT_TAIL_RATIO)
  const ids = [...new Set(text.match(ID_PATTERN) ?? [])].slice(0, 8)
  return promptText('production.section.excerpt', {
    tool,
    chars: String(text.length),
    ids: ids.length > 0 ? ids.join('、') : '无',
    head: text.slice(0, headChars),
    tail: text.slice(-tailChars),
  })
}

/** 保留段里超长的工具回执换成首尾摘录副本（其余消息原样引用）。 */
function shortenKeepReceipts(messages: BaseMessage[]): { messages: BaseMessage[]; shortened: number } {
  const namesByCallId = new Map<string, string>()
  for (const message of messages) {
    const calls = (message as { tool_calls?: { id?: unknown; name?: unknown }[] }).tool_calls
    if (!Array.isArray(calls)) continue
    for (const call of calls) {
      if (typeof call?.id === 'string' && typeof call?.name === 'string') namesByCallId.set(call.id, call.name)
    }
  }
  let shortened = 0
  const out = messages.map((message) => {
    if (message.getType() !== 'tool') return message
    const raw = message as unknown as { id?: unknown; content?: unknown; name?: unknown; tool_call_id?: unknown }
    const text = contentText(raw.content)
    if (text.length <= CONTEXT_RECEIPT_MAX_CHARS) return message
    shortened += 1
    return new ToolMessage({
      ...(typeof raw.id === 'string' && raw.id ? { id: raw.id } : {}),
      content: excerptOf(toolNameOf(message, namesByCallId), text, CONTEXT_RECEIPT_MAX_CHARS),
      tool_call_id: typeof raw.tool_call_id === 'string' ? raw.tool_call_id : '',
      ...(typeof raw.name === 'string' && raw.name ? { name: raw.name } : {}),
    })
  })
  return { messages: out, shortened }
}

/** 默认窗口下的历史预算（纯函数缺省值；中间件按 env 窗口另算）。 */
export const DEFAULT_CONTEXT_BUDGET = historyBudget(128_000, 0, 0, CHAT_MAX_TOKENS)

/**
 * 压缩方案（纯函数）：条数与估算 token 都不超阈值就不压；压的话丢掉最旧的部分、
 * 留最近 CONTEXT_KEEP_MESSAGES 条（按组对齐），摘要 + 保留段仍超预算就继续从
 * 保留段头部整组丢（最新一组永远保留），只剩一组还超就把其中的超长回执摘录。
 * 返回 null = 本轮不需要压缩。
 */
export function planCompaction(messages: BaseMessage[], options: CompactionOptions = {}): CompactionPlan | null {
  const budget = options.budget ?? DEFAULT_CONTEXT_BUDGET
  const previousTokens = estimateMessages(messages)
  if (messages.length <= CONTEXT_TRIGGER_MESSAGES && previousTokens < budget) return null
  const cutoff = safeCutoff(messages, Math.max(0, messages.length - CONTEXT_KEEP_MESSAGES))
  const drop: BaseMessage[] = messages.slice(0, cutoff)
  const groups = splitToolGroups(messages.slice(cutoff))
  if (drop.length === 0 && groups.length === 0) return null
  let keep: BaseMessage[] = groups.flat()
  let digest: string | null = drop.length > 0 ? digestOf(drop) : null
  let estimatedTokens = (digest ? estimate(digest) + 4 : 0) + estimateMessages(keep)
  while (estimatedTokens > budget && groups.length > 1) {
    drop.push(...groups.shift()!)
    keep = groups.flat()
    digest = digestOf(drop)
    estimatedTokens = estimate(digest) + 4 + estimateMessages(keep)
  }
  if (drop.length === 0 && estimatedTokens <= budget) return null
  if (estimatedTokens > budget) {
    const result = shortenKeepReceipts(keep)
    keep = result.messages
    estimatedTokens = (digest ? estimate(digest) + 4 : 0) + estimateMessages(keep)
  }
  return { drop, keep, digest, previousTokens, estimatedTokens }
}

/**
 * 压缩的状态更新：整段换掉——REMOVE_ALL 清空原历史，紧跟摘要（有可丢部分时）与
 * 保留段。由状态 reducer（messagesStateReducer）一次性算出新的消息数组。
 */
export function compactionUpdate(plan: CompactionPlan): BaseMessage[] {
  return [
    new RemoveMessage({ id: REMOVE_ALL_MESSAGES }),
    ...(plan.digest
      ? [
          new HumanMessage({
            id: `digest_${randomUUID().slice(0, 8)}`,
            content: plan.digest,
            additional_kwargs: { lc_source: 'summarization' },
          }),
        ]
      : []),
    ...plan.keep,
  ]
}

/**
 * 上下文压缩中间件：模型调用前检查状态里的消息条数与估算 token，超阈值就压一次。
 * 名字与 deepagents 内置的 SummarizationMiddleware 相同——装配时按名字替换，
 * 免得两套压缩口径并存。overheadTokens = 系统提示词 + 工具定义的估算（装配点算好，
 * beforeModel 的 state 里拿不到）；每次模型调用打一行 [context] 日志（与节级同格式）。
 */
export function createContextCompactionMiddleware(options: {
  threadId?: string | null
  overheadTokens?: number
  window?: number
} = {}) {
  return createMiddleware({
    name: 'SummarizationMiddleware',
    beforeModel: (state) => {
      const messages = (state as { messages?: BaseMessage[] }).messages ?? []
      const budget = historyBudget(options.window ?? getEnv().CHAT_CONTEXT_WINDOW, options.overheadTokens ?? 0, 0, CHAT_MAX_TOKENS)
      const plan = planCompaction(messages, { budget })
      console.log(
        `[context] lane=chat thread=${options.threadId ?? '-'} msgs=${messages.length}→${plan ? plan.keep.length + (plan.digest ? 1 : 0) : messages.length} est=${plan?.estimatedTokens ?? estimateMessages(messages)} budget=${budget} dropped=${plan?.drop.length ?? 0}`,
      )
      return plan ? { messages: compactionUpdate(plan) } : undefined
    },
  })
}
