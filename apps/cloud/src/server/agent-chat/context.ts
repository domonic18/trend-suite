import 'server-only'
import { randomUUID } from 'node:crypto'
import { createMiddleware } from 'langchain'
import { HumanMessage, RemoveMessage, type BaseMessage } from '@langchain/core/messages'
import { REMOVE_ALL_MESSAGES } from '@langchain/langgraph'
import { promptText } from '@/server/prompts/catalog'

/**
 * 上下文压缩（arch/08 §4）：会话的 checkpointer 状态只增不减——教师多轮对话 +
 * 工具往返 + 制作期几十条进度事件，条数无上限增长，迟早撑爆模型窗口
 * （表现为回复变慢、被截断、工具调用开始丢参数）。
 *
 * 口径：状态里的消息条数超阈值就压一次——只留最近若干条，丢掉的部分换成一段
 * **确定性摘要**（教师此前的指示 + 工具轨迹 + 此前结论）。不额外调模型：
 * 压缩本身不该再花一次模型调用，摘要失真由教师重述兜底。
 *
 * 落地：langchain 的 beforeModel 中间件在**状态更新**里写
 * `RemoveMessage(REMOVE_ALL_MESSAGES)` + 摘要 + 保留段，由状态 reducer 一次
 * 换掉整段历史并落进 checkpointer——压的是持久化状态，不只是本次请求。
 * 中间件与 deepagents 内置的 SummarizationMiddleware **同名即替换**：内置那套
 * 只改本次请求，还把历史转存进 backend 文件（StateBackend 的文件也在
 * checkpoint 里），反而让状态更大。
 */

/** 触发压缩的消息条数（checkpointer 状态里的条数）。 */
export const CONTEXT_TRIGGER_MESSAGES = 60
/** 压缩后保留的最近消息条数。 */
export const CONTEXT_KEEP_MESSAGES = 24
/** 摘要里保留的教师指示条数（目标与目录常在最前面，不能整段丢）。 */
export const CONTEXT_DIGEST_TEACHER_MESSAGES = 8
/** 摘要里教师指示与结论各自的截断长度。 */
const DIGEST_TEXT_MAX = 220

export type CompactionPlan = {
  /** 要丢掉的消息（按状态里的原顺序）。 */
  drop: BaseMessage[]
  /** 保留的消息（最近若干条）。 */
  keep: BaseMessage[]
  /** 丢掉部分的摘要（写回状态，作为一条 human 消息）。 */
  digest: string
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

/**
 * 压缩方案（纯函数）：条数不超阈值就不压；压的话丢掉最旧的部分、留最近
 * CONTEXT_KEEP_MESSAGES 条，并给出摘要。返回 null = 本轮不需要压缩。
 */
export function planCompaction(messages: BaseMessage[]): CompactionPlan | null {
  if (messages.length <= CONTEXT_TRIGGER_MESSAGES) return null
  const cutoff = safeCutoff(messages, messages.length - CONTEXT_KEEP_MESSAGES)
  if (cutoff <= 0) return null
  const drop = messages.slice(0, cutoff)
  const keep = messages.slice(cutoff)
  if (drop.length === 0) return null
  return { drop, keep, digest: digestOf(drop) }
}

/**
 * 压缩的状态更新：整段换掉——REMOVE_ALL 清空原历史，紧跟摘要与保留段。
 * 由状态 reducer（messagesStateReducer）一次性算出新的消息数组。
 */
export function compactionUpdate(plan: CompactionPlan): BaseMessage[] {
  return [
    new RemoveMessage({ id: REMOVE_ALL_MESSAGES }),
    new HumanMessage({
      id: `digest_${randomUUID().slice(0, 8)}`,
      content: plan.digest,
      additional_kwargs: { lc_source: 'summarization' },
    }),
    ...plan.keep,
  ]
}

/**
 * 上下文压缩中间件：模型调用前检查状态里的消息条数，超阈值就压一次。
 * 名字与 deepagents 内置的 SummarizationMiddleware 相同——装配时按名字替换，
 * 免得两套压缩口径并存。
 */
export function createContextCompactionMiddleware() {
  return createMiddleware({
    name: 'SummarizationMiddleware',
    beforeModel: (state) => {
      const messages = (state as { messages?: BaseMessage[] }).messages ?? []
      const plan = planCompaction(messages)
      if (!plan) return undefined
      return { messages: compactionUpdate(plan) }
    },
  })
}
