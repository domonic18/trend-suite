import 'server-only'
import { ToolMessage, type BaseMessage } from '@langchain/core/messages'
import { AGENT_EVENT_KIND, type AgentToolOp } from '@trend-suite/contracts'
import { insertEvent } from './repo'

/**
 * 双车道公共 agent 运行时（chat 对话轮 production/agent.ts 的节级轮共用）。
 *
 * 两个装配点（agent-chat/engine.ts 的 createDeepAgent 与 production/agent.ts 的
 * createAgent）的差异只在声明面：模型参数、工具集、checkpointer 键、取消边界（chat
 * 轮边界 throw，节级工具边界 CANCELED）、提示词。它们之下那套「流事件 → 迭代缓冲 →
 * agent_events 落库 + live 行发布」的机械完全同构，收敛在这里单源维护。
 *
 * 不变量：
 * - 落库序 = 模型实际产出序：思考 → 正文 → 已收口的工具行，迭代边界 flush；
 * - 没跑完的工具行（中断时刻在途）不落库——只有结果行才值得留痕；
 * - catch-flush 只在本层执行一次：调用点 catch 不得再 flush（会重复落事件）；
 * - 过程可见不参与业务判定：ai_run 对账失败按 null 继续落事件。
 */

/** 流循环所需的 agent 最小面（对齐 langchain createAgent 返回的图实例）。 */
export interface AnyAgent {
  streamEvents(input: unknown, config: unknown): AsyncIterable<unknown>
  getState(config: unknown): Promise<unknown>
  invoke(input: unknown, config: unknown): Promise<unknown>
}

export type ToolRecord = {
  callId: string
  name: string
  argsSummary: string
  status: 'running' | 'ok' | 'err'
  latencyMs: number | null
  resultSummary: string | null
  rawArgs?: unknown
  rawResult?: unknown
}

export type ToolTraceSink = (entry: {
  callId: string
  toolName: string
  rawArgs: unknown
  rawResult: unknown
  ok: boolean
  latencyMs: number | null
  aiRunId: string | null
}) => Promise<void>

export type IterationBuffer = {
  text: string
  thinking: string
  thinkingStart: number | null
  thinkingEnd: number | null
  tools: ToolRecord[]
  toolIndex: Map<string, number>
}

export function freshBuffer(): IterationBuffer {
  return { text: '', thinking: '', thinkingStart: null, thinkingEnd: null, tools: [], toolIndex: new Map() }
}

/** live 发布的最小公共面（LiveTurnPublisher 与 SectionLiveSink 结构兼容）。 */
export type RuntimeLiveSink = {
  addText(chunk: string): void
  addThinking(chunk: string): void
  startTool(callId: string, name: string, label: string, op: AgentToolOp, argsSummary: string): void
  endTool(callId: string, status: 'ok' | 'err', latencyMs: number): void
  tick(): Promise<void>
}

/** 工具的教师口径映射：两车道各自的标签表/操作类别表经此传入。 */
export type ToolMeta = {
  labelOf: (name: string) => string
  opOf: (name: string) => AgentToolOp
}

export function textOf(message: BaseMessage): string {
  const content: unknown = message.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : ((part as { text?: string }).text ?? '')))
      .join('')
  }
  return ''
}

/** 模型思考过程（通道解析的 reasoning_content 块）；无则 null。 */
export function reasoningOf(message: BaseMessage): string | null {
  const reasoning = (message as { additional_kwargs?: Record<string, unknown> }).additional_kwargs?.[
    'reasoning_content'
  ]
  return typeof reasoning === 'string' && reasoning.trim().length > 0 ? reasoning : null
}

export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/**
 * 迭代边界落库（返回的 flusher 由 consumeAgentStream 在边界调用）。
 * aiRunId 对账是车道差异（chat 按轮起点时间窗、节级纯 FIFO），经 takeAiRunId
 * 传入；used 集合由 flusher 持有，同一轮次内不重复认领。
 */
export function createIterationFlusher(fields: {
  threadId: string | null
  runId: string | null
  sectionTitle: string | null
  takeAiRunId: (used: Set<string>) => Promise<string | null>
  recordTrace?: ToolTraceSink
} & ToolMeta): (buffer: IterationBuffer) => Promise<void> {
  const usedRuns = new Set<string>()
  return async (buffer) => {
    const tools = buffer.tools.filter((tool) => tool.status !== 'running')
    const hasContent = buffer.text.length > 0 || buffer.thinking.length > 0 || tools.length > 0
    // 锚可空（节级过程可见缺席）：事件无处可落，跳过。
    if (!hasContent || !fields.threadId || !fields.runId) return
    const aiRunId = await fields.takeAiRunId(usedRuns).catch(() => null)
    if (aiRunId) usedRuns.add(aiRunId)
    if (buffer.thinking.length > 0) {
      const durationMs =
        buffer.thinkingStart !== null && buffer.thinkingEnd !== null
          ? Math.max(0, buffer.thinkingEnd - buffer.thinkingStart)
          : 0
      await insertEvent(
        fields.threadId,
        AGENT_EVENT_KIND.thinking,
        { text: buffer.thinking, durationMs },
        { runId: fields.runId, aiRunId },
      )
    }
    if (buffer.text.length > 0) {
      await insertEvent(
        fields.threadId,
        AGENT_EVENT_KIND.assistantMessage,
        { text: buffer.text, sectionTitle: fields.sectionTitle },
        { runId: fields.runId, aiRunId },
      )
    }
    for (const tool of tools) {
      await insertEvent(
        fields.threadId,
        AGENT_EVENT_KIND.toolCall,
        {
          callId: tool.callId,
          name: tool.name,
          label: fields.labelOf(tool.name),
          op: fields.opOf(tool.name),
          argsSummary: tool.argsSummary || null,
          resultSummary: tool.resultSummary,
          ok: tool.status === 'ok',
          durationMs: tool.latencyMs,
          sectionTitle: fields.sectionTitle,
        },
        { runId: fields.runId, aiRunId },
      )
      if (fields.recordTrace) {
        await fields
          .recordTrace({
            callId: tool.callId,
            toolName: tool.name,
            rawArgs: tool.rawArgs,
            rawResult: tool.rawResult,
            ok: tool.status === 'ok',
            latencyMs: tool.latencyMs,
            aiRunId,
          })
          .catch(() => undefined)
      }
    }
  }
}

/**
 * 消费一次 agent 流：streamEvents v2 的事件进迭代缓冲（工具抛错走 on_tool_error，
 * 没有 on_tool_end），迭代边界 flush，live 实时发布。循环正常结束做终 flush；
 * 异常时 best-effort flush 后原样上抛（已产出部分对教师可见，失败不掩盖原错误）
 * ——调用点 catch 不再 flush。
 *
 * produced：本轮是否有过产出（正文/思考分片/工具调用；流式路径的空回复不抛
 * 错，靠它识别「没产出」）。
 * onIterationStart：仅 chat 车道传——迭代边界处查停止请求，命中即 throw
 * 取消哨兵（节级取消在工具边界，不经过这里）。
 */
export async function consumeAgentStream(opts: {
  agent: AnyAgent
  input: unknown
  config: unknown
  flush: (buffer: IterationBuffer) => Promise<void>
  live: RuntimeLiveSink | null
  argsSummaryOf: (name: string, input: Record<string, unknown> | undefined) => string
  /** output 是工具返回串（ToolMessage 已拆）或抛出的 Error。 */
  toolResultOf: (output: unknown) => { ok: boolean; summary: string | null }
  onIterationStart?: () => Promise<void>
} & ToolMeta): Promise<{ produced: boolean }> {
  let buffer = freshBuffer()
  const toolStart = new Map<string, number>()
  let produced = false
  try {
    for await (const ev of opts.agent.streamEvents(opts.input, { version: 'v2', ...(opts.config as object) })) {
      const event = (ev as { event?: string }).event
      if (event === 'on_chat_model_start') {
        // 迭代边界：上一段的思考/正文/工具行落库，开新缓冲。
        await opts.flush(buffer)
        buffer = freshBuffer()
        await opts.onIterationStart?.()
      } else if (event === 'on_chat_model_stream') {
        const chunk = (ev as { data?: { chunk?: BaseMessage } }).data?.chunk
        if (chunk) {
          const text = textOf(chunk)
          const thinking = reasoningOf(chunk) ?? ''
          if (text.length > 0) {
            produced = true
            buffer.text += text
            opts.live?.addText(text)
          }
          if (thinking.length > 0) {
            produced = true
            if (buffer.thinkingStart === null) buffer.thinkingStart = Date.now()
            buffer.thinkingEnd = Date.now()
            buffer.thinking += thinking
            opts.live?.addThinking(thinking)
          }
        }
        await opts.live?.tick()
      } else if (event === 'on_tool_start') {
        produced = true
        const callId = (ev as { run_id?: string }).run_id ?? ''
        const name = (ev as { name?: string }).name ?? '工具'
        const toolInput = (ev as { data?: { input?: Record<string, unknown> } }).data?.input
        const argsSummary = opts.argsSummaryOf(name, toolInput)
        toolStart.set(callId, Date.now())
        buffer.toolIndex.set(callId, buffer.tools.length)
        buffer.tools.push({
          callId,
          name,
          argsSummary,
          status: 'running',
          latencyMs: null,
          resultSummary: null,
          rawArgs: toolInput,
        })
        opts.live?.startTool(callId, name, opts.labelOf(name), opts.opOf(name), argsSummary)
        await opts.live?.tick()
      } else if (event === 'on_tool_end') {
        const callId = (ev as { run_id?: string }).run_id ?? ''
        const startedAt = toolStart.get(callId)
        if (startedAt === undefined) continue
        toolStart.delete(callId)
        const raw = (ev as { data?: { output?: unknown } }).data?.output
        // ToolNode 带 tool_call_id 调工具，StructuredTool 把返回串包成 ToolMessage
        // （status 恒为 success，REJECTED 也在 content 里）——车道判定只认 content。
        const output = raw instanceof ToolMessage ? textOf(raw) : raw
        const outcome = opts.toolResultOf(output)
        const latencyMs = Date.now() - startedAt
        const index = buffer.toolIndex.get(callId)
        if (index !== undefined) {
          const prev = buffer.tools[index]!
          buffer.tools[index] = {
            ...prev,
            status: outcome.ok ? 'ok' : 'err',
            latencyMs,
            resultSummary: outcome.summary,
            rawResult: raw,
          }
          buffer.toolIndex.delete(callId)
        }
        opts.live?.endTool(callId, outcome.ok ? 'ok' : 'err', latencyMs)
        await opts.live?.tick()
      } else if (event === 'on_tool_error') {
        // 工具抛错没有 on_tool_end：这里收口，否则行永远「进行中」、轨迹缺一条。
        const callId = (ev as { run_id?: string }).run_id ?? ''
        const startedAt = toolStart.get(callId)
        if (startedAt === undefined) continue
        toolStart.delete(callId)
        const error = (ev as { data?: { error?: unknown } }).data?.error
        const outcome = opts.toolResultOf(error)
        const latencyMs = Date.now() - startedAt
        const index = buffer.toolIndex.get(callId)
        if (index !== undefined) {
          const prev = buffer.tools[index]!
          buffer.tools[index] = {
            ...prev,
            status: 'err',
            latencyMs,
            resultSummary: outcome.summary,
            rawResult: error,
          }
          buffer.toolIndex.delete(callId)
        }
        opts.live?.endTool(callId, 'err', latencyMs)
        await opts.live?.tick()
      }
    }
    await opts.flush(buffer)
  } catch (err) {
    await opts.flush(buffer).catch(() => undefined)
    throw err
  }
  return { produced }
}
