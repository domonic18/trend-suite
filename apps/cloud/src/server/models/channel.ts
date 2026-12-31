import 'server-only'
import {
  AIMessage,
  AIMessageChunk,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
  type StandardMessageStructure,
  type ToolCall,
} from '@langchain/core/messages'
import { BaseChatModel, type BaseChatModelCallOptions, type BaseChatModelParams } from '@langchain/core/language_models/chat_models'
import type { CallbackManagerForLLMRun } from '@langchain/core/callbacks/manager'
import type { ChatGeneration, ChatResult } from '@langchain/core/outputs'
import { ChatGenerationChunk } from '@langchain/core/outputs'
import { newId } from '@/server/lib/ids'
import { openSecret } from '@/server/lib/crypto'
import {
  findBinding,
  findDefaultModel,
  findModelById,
  updateModel,
  type ModelRow,
} from './repo'
import { normalizeBaseUrl } from './service'
import { toOpenAiTool, type WireToolDef } from './openai-tool'
import { LlmError, type LlmChannel, type LlmPurpose } from '@/server/llm/errors'
import { assertProducerBudget, failRun, finishRun, startRun } from '@/server/llm/ledger'
import type { FetchLike } from '@/server/llm/gateway'
import { adapterOf, resolveLlmProtocol } from '@/server/llm/protocol'
import type { StreamDelta } from '@/server/llm/stream-parse'

/**
 * Agent 线的模型通道（arch/07 §9 主备切换，SP4 落产）：BaseChatModel 子类包住
 * 我们的 HTTP 调用——密钥不出服务边界、逐次落 ai_runs/ai_usage_events。
 * 方案期对话与节级生产共用同一通道（streaming 开关分流）。
 * deepagents 只见到一个会 bindTools 的 chat model；工具 schema 经 toOpenAiTool
 * 归一成 openai function 形态（zod v4 直转，保住 .describe() 字段级指引），
 * 双协议 wire 各自序列化。
 */

/** 通道的默认调用超时；节级 Agent 的真实超时由 limits.ts 的 SECTION_LLM_TIMEOUT_MS 给。 */
export const DEFAULT_CALL_TIMEOUT_MS = 120_000
const CALL_TEMPERATURE = 0.2
/** 通道的默认输出预算；节级 Agent 的真实预算由 limits.ts 的 SECTION_LLM_MAX_TOKENS 给。 */
export const DEFAULT_MAX_TOKENS = 4096
/** 可重试失败后的条目冷却：主模型连续失败时备模型顶上（arch/07 §9）。 */
const COOLDOWN_MS = 60_000

export type TrendChatModelFields = {
  /** 任务键（绑定解析 + ai_runs.task_key 记账）。 */
  task: string
  purpose: LlmPurpose
  /** 记账归属（production_step → production_tasks.id）。 */
  refType: string
  refId: string
  maxTokens?: number
  /** 单次调用超时（ms）：产物越大的步越久——正文一步 1200~3000 字，120s 不够。 */
  timeoutMs?: number
  /**
   * 是否走流式（arch/08 §2）：方案期对话与节级生产都开——正文/思考分片、
   * 工具调用进行中经 streamEvents 收口落 transcript 事件。默认关只留给
   * 非对话线的一次性调用。
   */
  streaming?: boolean
  /** 测试注入：替换 fetch（协议往返单测不打真实网络）。 */
  fetchImpl?: FetchLike
}

type TrendCallOptions = BaseChatModelCallOptions & { tools?: unknown[] }

// ---------------------------------------------------------------- 候选解析（主 → 备）

export async function resolveTaskCandidates(
  task: string,
  purpose: LlmPurpose,
): Promise<LlmChannel[]> {
  const binding = await findBinding(task)
  const rows: ModelRow[] = binding
    ? await pickModels([binding.primary_model_id, binding.backup_model_id])
    : await pickDefault(purpose)
  const now = Date.now()
  const healthy: LlmChannel[] = []
  const cooling: LlmChannel[] = []
  for (const row of rows) {
    if (row.status !== 'active') continue
    const apiKey = openSecret(row.api_key_enc)
    if (!apiKey || !row.base_url) continue
    const channel: LlmChannel = {
      modelId: row.id,
      model: row.model,
      provider: row.provider,
      protocol: resolveLlmProtocol(row.protocol),
      baseUrl: normalizeBaseUrl(row.base_url),
      apiKey,
    }
    // 冷却中的条目让位给健康条目；候选全冷却时仍回落使用（宁可重试冷却模型，不可无模型可用）。
    if (row.cooldown_until && row.cooldown_until.getTime() > now) cooling.push(channel)
    else healthy.push(channel)
  }
  return healthy.length > 0 ? healthy : cooling
}

async function pickModels(ids: (string | null)[]): Promise<ModelRow[]> {
  const rows: ModelRow[] = []
  for (const id of ids) {
    if (!id) continue
    const row = await findModelById(id)
    if (row) rows.push(row)
  }
  return rows
}

async function pickDefault(purpose: LlmPurpose): Promise<ModelRow[]> {
  const row = await findDefaultModel(purpose)
  return row ? [row] : []
}

// ---------------------------------------------------------------- 双协议 wire

type OpenAiToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } }

type OpenAiMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null | OpenAiContentPart[]
  tool_calls?: OpenAiToolCall[]
  tool_call_id?: string
}

type OpenAiContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

/** 图片块的进程内形态（页版车道的截图）：base64 + MIME，从 langchain 的 content 块里解出。 */
type ImagePart = { mime: string; data: string }

/** data: URL → base64 与 MIME；不是 data: 图片地址的一律丢弃（不往上游发外链）。 */
function parseDataUrl(url: string): ImagePart | null {
  const match = /^data:([a-z]+\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(url)
  if (!match) return null
  return { mime: match[1] === 'image/jpg' ? 'image/jpeg' : match[1]!, data: match[2]! }
}

function imagePartsOf(content: unknown): ImagePart[] {
  if (!Array.isArray(content)) return []
  const out: ImagePart[] = []
  for (const part of content) {
    if (!part || typeof part !== 'object') continue
    const raw = part as {
      type?: string
      image_url?: { url?: string } | string
      source?: { type?: string; media_type?: string; data?: string }
    }
    if (raw.type === 'image_url') {
      const url = typeof raw.image_url === 'string' ? raw.image_url : raw.image_url?.url
      const parsed = url ? parseDataUrl(url) : null
      if (parsed) out.push(parsed)
    } else if (raw.type === 'image' && raw.source?.type === 'base64' && typeof raw.source.data === 'string') {
      out.push({ mime: raw.source.media_type ?? 'image/jpeg', data: raw.source.data })
    }
  }
  return out
}

const dataUrlOf = (image: ImagePart): string => `data:${image.mime};base64,${image.data}`

/** 文本 + 图片 → openai 的 content 数组；没有图片时调用方仍走字符串（行为不变）。 */
function openAiContentOf(text: string, images: ImagePart[]): OpenAiContentPart[] {
  return [
    ...(text ? [{ type: 'text' as const, text }] : []),
    ...images.map((image) => ({ type: 'image_url' as const, image_url: { url: dataUrlOf(image) } })),
  ]
}

type AnthropicImageSource = { type: 'base64'; media_type: string; data: string }

type AnthropicContentPart = { type: 'text'; text: string } | { type: 'image'; source: AnthropicImageSource }

type AnthropicBlock =
  | AnthropicContentPart
  | { type: 'thinking'; thinking: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string | AnthropicContentPart[] }

type WireToolCall = { id: string; name: string; args: Record<string, unknown> }

type WireCompletion = {
  text: string
  /** 思考过程（DeepSeek reasoning_content / Anthropic thinking 块）；无则 null。 */
  reasoning: string | null
  toolCalls: WireToolCall[]
  tokensIn: number | null
  tokensOut: number | null
  /** 缓存/思考细分（arch/07 §9.1 归一口径）；厂商没给为 null。 */
  tokensCached: number | null
  tokensReasoning: number | null
}

function textOf(message: BaseMessage): string {
  const content: unknown = message.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : ((part as { text?: string }).text ?? '')))
      .join('')
  }
  return ''
}

function toOpenAiMessages(messages: BaseMessage[]): OpenAiMessage[] {
  const out: OpenAiMessage[] = []
  for (const message of messages) {
    const text = textOf(message)
    // 页版车道的截图（content 块里的 image_url）：工具回执与用户消息都可能带图，
    // 没有图片时仍走纯字符串，老链路一个字节都不变。
    const images = imagePartsOf(message.content)
    if (message instanceof SystemMessage) {
      out.push({ role: 'system', content: text })
    } else if (message instanceof ToolMessage) {
      out.push({
        role: 'tool',
        content: images.length > 0 ? openAiContentOf(text, images) : text,
        tool_call_id: message.tool_call_id,
      })
    } else if (message instanceof AIMessage) {
      const toolCalls = (message.tool_calls ?? []).map((tc, index) => ({
        id: tc.id ?? `call_${index}`,
        type: 'function' as const,
        function: { name: tc.name, arguments: JSON.stringify(tc.args ?? {}) },
      }))
      out.push({
        role: 'assistant',
        content: text.length > 0 ? text : null,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      })
    } else {
      out.push({ role: 'user', content: images.length > 0 ? openAiContentOf(text, images) : text })
    }
  }
  return out
}

/** anthropic 要求 user/assistant 严格交替：同角色相邻时块合并进同一条。 */
function toAnthropicMessages(
  messages: BaseMessage[],
): { system: string; messages: { role: 'user' | 'assistant'; content: AnthropicBlock[] }[] } {
  const systemParts: string[] = []
  const out: { role: 'user' | 'assistant'; content: AnthropicBlock[] }[] = []
  let synthetic = 0
  const push = (role: 'user' | 'assistant', block: AnthropicBlock): void => {
    const last = out[out.length - 1]
    if (last && last.role === role) last.content.push(block)
    else out.push({ role, content: [block] })
  }
  for (const message of messages) {
    const text = textOf(message)
    const images = imagePartsOf(message.content)
    if (message instanceof SystemMessage) {
      systemParts.push(text)
    } else if (message instanceof ToolMessage) {
      // 带图的工具回执：anthropic 的 tool_result 收 content 块数组（文本 + image）。
      const content: string | AnthropicContentPart[] =
        images.length > 0
          ? [
              { type: 'text', text },
              ...images.map((image) => ({
                type: 'image' as const,
                source: { type: 'base64' as const, media_type: image.mime, data: image.data },
              })),
            ]
          : text
      push('user', { type: 'tool_result', tool_use_id: message.tool_call_id, content })
    } else if (message instanceof AIMessage) {
      const toolCalls = message.tool_calls ?? []
      if (text.length > 0) push('assistant', { type: 'text', text })
      for (const tc of toolCalls) {
        push('assistant', {
          type: 'tool_use',
          id: tc.id ?? `call_${synthetic++}`,
          name: tc.name,
          input: tc.args ?? {},
        })
      }
      if (text.length === 0 && toolCalls.length === 0) continue
    } else {
      if (text.length > 0 || images.length === 0) push('user', { type: 'text', text })
      for (const image of images) {
        push('user', {
          type: 'image',
          source: { type: 'base64', media_type: image.mime, data: image.data },
        })
      }
    }
  }
  return { system: systemParts.join('\n\n'), messages: out }
}

function wireToolNames(tools: unknown[] | undefined): WireToolDef[] {
  if (!tools || tools.length === 0) return []
  return tools.map((tool) => {
    const def = toOpenAiTool(tool).function
    return {
      name: def.name,
      description: def.description,
      parameters: def.parameters ?? {},
    }
  })
}

/** 调用方取消的统一口径（ai_runs.summary 与引擎喂回重试提示词的都是这句）。 */
const CALLER_CANCELED_MESSAGE = '模型调用已取消（节运行墙钟到期或收到停止请求）'

/** 单次调用超时与调用方的取消信号（节运行墙钟/停止请求）合并：任一先到都断开在途请求。 */
function requestSignal(timeoutMs: number, caller?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return caller ? AbortSignal.any([timeout, caller]) : timeout
}

function toFetchError(err: unknown, caller?: AbortSignal): LlmError {
  // 调用方主动取消不是模型的错：不冷却主模型、不换备候选（备候选的请求同样会被立刻取消）。
  if (caller?.aborted) {
    return new LlmError(CALLER_CANCELED_MESSAGE, {
      retryable: false,
      code: 'llm_canceled',
    })
  }
  const name = (err as Error).name
  if (name === 'TimeoutError' || name === 'AbortError') {
    return new LlmError('模型调用超时', { retryable: true, code: 'llm_timeout' })
  }
  return new LlmError(`模型连接失败：${(err as Error).message}`, { retryable: true, code: 'llm_network' })
}

function throwForStatus(status: number, bodyText: string): void {
  const snippet = bodyText.replace(/\s+/g, ' ').slice(0, 200)
  if (status === 429 || status >= 500) {
    throw new LlmError(`上游返回 ${status}：${snippet}`, { retryable: true, code: 'llm_upstream' })
  }
  if (status < 200 || status >= 300) {
    throw new LlmError(`上游返回 ${status}：${snippet}`, { retryable: false, code: 'llm_upstream' })
  }
}

function parseJsonPayload<T>(text: string): T {
  try {
    return JSON.parse(text) as T
  } catch {
    throw new LlmError('模型返回不是合法 JSON', { retryable: true, code: 'llm_bad_json' })
  }
}

// ---------------------------------------------------------------- 通道本体

export class TrendChatModel extends BaseChatModel<TrendCallOptions> {
  private readonly task: string
  private readonly purpose: LlmPurpose
  private readonly refType: string
  private readonly refId: string
  private readonly maxTokens: number
  private readonly timeoutMs: number
  private readonly streaming: boolean
  private readonly fetchImpl: FetchLike

  constructor(fields: TrendChatModelFields & BaseChatModelParams) {
    super(fields)
    this.task = fields.task
    this.purpose = fields.purpose
    this.refType = fields.refType
    this.refId = fields.refId
    this.maxTokens = fields.maxTokens ?? DEFAULT_MAX_TOKENS
    this.timeoutMs = fields.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS
    this.streaming = fields.streaming ?? false
    this.fetchImpl = fields.fetchImpl ?? ((url, init) => fetch(url, init))
  }

  override _llmType(): string {
    return 'trend_channel'
  }

  override bindTools(tools: unknown[], kwargs?: Partial<TrendCallOptions>) {
    // 传给上游的统一是 openai function 形态；anthropic 侧由 callAnthropic 再映射。
    const wire = tools.map(toOpenAiTool)
    return this.withConfig({ tools: wire, ...kwargs } as Partial<TrendCallOptions>)
  }

  /**
   * 一次 agent 调用 = 一条候选链：主失败（可重试类）→ 冷却主模型 → 备顶上。
   * 每个候选各记一条 ai_run；不可重试错误（配置缺失/预算触线）直接抛。
   */
  async _generate(messages: BaseMessage[], options: TrendCallOptions): Promise<ChatResult> {
    await assertProducerBudget()
    const candidates = await resolveTaskCandidates(this.task, this.purpose)
    if (candidates.length === 0) {
      throw new LlmError(`任务 ${this.task} 无可用模型（未绑定或全部冷却/禁用）`, {
        retryable: false,
        code: 'model_not_configured',
      })
    }
    let lastError: LlmError | null = null
    for (const channel of candidates) {
      try {
        return await this.callChannel(channel, messages, options)
      } catch (err) {
        if (err instanceof LlmError && err.retryable) {
          lastError = err
          await updateModel(channel.modelId, { cooldownUntil: new Date(Date.now() + COOLDOWN_MS) }).catch(
            () => undefined,
          )
          continue
        }
        throw err
      }
    }
    throw (
      lastError ??
      new LlmError('模型调用失败：候选链耗尽', { retryable: true, code: 'llm_internal' })
    )
  }

  private async callChannel(
    channel: LlmChannel,
    messages: BaseMessage[],
    options: TrendCallOptions,
  ): Promise<ChatResult> {
    const runId = newId('aiRun')
    await startRun({ task: this.task, refType: this.refType, refId: this.refId, channel, runId })
    const started = Date.now()
    try {
      const completion =
        channel.protocol === 'anthropic'
          ? await this.callAnthropic(channel, messages, options)
          : await this.callOpenai(channel, messages, options)
      const latencyMs = Date.now() - started
      const summary =
        completion.text.length > 0 ? completion.text : `tool_calls:${completion.toolCalls.length}`
      await finishRun({
        runId,
        tokensIn: completion.tokensIn,
        tokensOut: completion.tokensOut,
        tokensCached: completion.tokensCached,
        tokensReasoning: completion.tokensReasoning,
        latencyMs,
        summary,
      })
      const toolCalls: ToolCall[] = completion.toolCalls.map((tc) => ({
        id: tc.id,
        name: tc.name,
        args: tc.args,
        type: 'tool_call',
      }))
      const message = new AIMessage({
        content: completion.text,
        tool_calls: toolCalls,
        ...(completion.reasoning ? { additional_kwargs: { reasoning_content: completion.reasoning } } : {}),
      })
      const generation: ChatGeneration = { text: completion.text, message }
      return {
        generations: [generation],
        llmOutput: {
          tokenUsage: {
            promptTokens: completion.tokensIn ?? 0,
            completionTokens: completion.tokensOut ?? 0,
            totalTokens: (completion.tokensIn ?? 0) + (completion.tokensOut ?? 0),
          },
        },
      }
    } catch (err) {
      const isLlm = err instanceof LlmError
      await failRun({
        runId,
        code: isLlm ? err.code : 'llm_internal',
        message: (err as Error).message,
        tokensIn: isLlm ? err.tokensIn : null,
        tokensOut: isLlm ? err.tokensOut : null,
        tokensCached: isLlm ? err.tokensCached : null,
        tokensReasoning: isLlm ? err.tokensReasoning : null,
        latencyMs: Date.now() - started,
      }).catch(() => undefined)
      if (isLlm) throw err
      throw new LlmError(`模型调用失败：${(err as Error).message}`, {
        retryable: true,
        code: 'llm_internal',
      })
    }
  }

  /**
   * openai 请求体（**流式与非流式共用一份**）：wire 形状只此一处，
   * 两边各写一遍就会出现「非流式通、流式不通」。
   */
  private buildOpenaiBody(
    channel: LlmChannel,
    messages: BaseMessage[],
    options: TrendCallOptions,
    stream = false,
  ): Record<string, unknown> {
    const toolDefs = wireToolNames(options.tools)
    const body: Record<string, unknown> = {
      model: channel.model,
      max_tokens: this.maxTokens,
      temperature: CALL_TEMPERATURE,
      messages: toOpenAiMessages(messages),
    }
    if (toolDefs.length > 0) {
      body.tools = toolDefs.map((def) => ({ type: 'function', function: def }))
    }
    if (stream) {
      body.stream = true
      // 不带这个，流式响应里没有 usage → token 记账丢。
      body.stream_options = { include_usage: true }
    }
    return body
  }

  /** anthropic 请求体（流式与非流式共用一份）。 */
  private buildAnthropicBody(
    channel: LlmChannel,
    messages: BaseMessage[],
    options: TrendCallOptions,
    stream = false,
  ): Record<string, unknown> {
    const { system, messages: wireMessages } = toAnthropicMessages(messages)
    const toolDefs = wireToolNames(options.tools)
    const body: Record<string, unknown> = {
      model: channel.model,
      max_tokens: this.maxTokens,
      temperature: CALL_TEMPERATURE,
      system: system.length > 0 ? system : undefined,
      messages: wireMessages,
    }
    if (toolDefs.length > 0) {
      body.tools = toolDefs.map((def) => ({
        name: def.name,
        description: def.description,
        input_schema: def.parameters,
      }))
    }
    if (stream) body.stream = true
    return body
  }

  /**
   * 流式调用（arch/08 §3）：上游 stream:true，逐帧解析成分片。
   *
   * langchain 只在「回调声明 prefer-streaming **且**模型覆写了本方法」时
   * 才走这条通路，否则退回 `_generate`（一次性拿完整响应体）——
   * 覆写本方法本身就是「这条通道支持流式」的开关。
   *
   * 每片还要自己调 `handleLLMNewToken`：core 1.x 的 `_generateUncached`
   * 只聚合分片、不发事件，事件由模型侧发（langchain 自带的测试模型同此口径）。
   * 不发这一下，引擎就收不到 `on_chat_model_stream`，界面仍是一次性蹦出。
   */
  override async *_streamResponseChunks(
    messages: BaseMessage[],
    options: TrendCallOptions,
    runManager?: CallbackManagerForLLMRun,
  ): AsyncGenerator<ChatGenerationChunk> {
    if (!this.streaming) {
      // 非流式通道（节级生产）：退化成一次性结果，行为与 _generate 一致。
      const result = await this._generate(messages, options)
      const generation = result.generations[0]
      if (!generation) return
      yield new ChatGenerationChunk({
        text: generation.text,
        message: generation.message as AIMessageChunk,
      })
      return
    }
    await assertProducerBudget()
    const candidates = await resolveTaskCandidates(this.task, this.purpose)
    if (candidates.length === 0) {
      throw new LlmError(`任务 ${this.task} 无可用模型（未绑定或全部冷却/禁用）`, {
        retryable: false,
        code: 'model_not_configured',
      })
    }
    let lastError: LlmError | null = null
    for (const channel of candidates) {
      let yielded = false
      try {
        for await (const chunk of this.streamChannel(channel, messages, options, runManager)) {
          yielded = true
          yield chunk
        }
        return
      } catch (err) {
        // 已经吐过分片就不能换候选重试——重来的内容会与已吐出的重复。
        if (yielded) throw err
        if (err instanceof LlmError && err.retryable) {
          lastError = err
          await updateModel(channel.modelId, { cooldownUntil: new Date(Date.now() + COOLDOWN_MS) }).catch(
            () => undefined,
          )
          continue
        }
        throw err
      }
    }
    throw (
      lastError ??
      new LlmError('模型调用失败：候选链耗尽', { retryable: true, code: 'llm_internal' })
    )
  }

  /** 单个候选的流式往返：记账 + 读流 + 吐分片。 */
  private async *streamChannel(
    channel: LlmChannel,
    messages: BaseMessage[],
    options: TrendCallOptions,
    runManager?: CallbackManagerForLLMRun,
  ): AsyncGenerator<ChatGenerationChunk> {
    const runId = newId('aiRun')
    await startRun({ task: this.task, refType: this.refType, refId: this.refId, channel, runId })
    const started = Date.now()
    // 用量提升到 try 外：流中途失败时已到的 usage 也要进失败台账（花了钱不能不算）。
    let tokensIn: number | null = null
    let tokensOut: number | null = null
    let tokensCached: number | null = null
    let tokensReasoning: number | null = null
    /** 记账是否已收口：finally 兜底要靠它区分「已记完成/失败」与「消费方中途停了」。 */
    let closed = false
    try {
      const adapter = adapterOf(channel.protocol)
      const parser = adapter.createStreamParser()
      const url = adapter.endpoint(channel.baseUrl)
      const body =
        channel.protocol === 'anthropic'
          ? this.buildAnthropicBody(channel, messages, options, true)
          : this.buildOpenaiBody(channel, messages, options, true)
      let res: Response
      try {
        res = await this.fetchImpl(url, {
          method: 'POST',
          headers: { ...adapter.headers(channel.apiKey), 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: requestSignal(this.timeoutMs, options.signal),
        })
      } catch (err) {
        throw toFetchError(err, options.signal)
      }
      if (!res.ok) {
        const text = await res.text()
        throwForStatus(res.status, text)
      }
      if (!res.body) {
        throw new LlmError('上游返回空响应体', { retryable: true, code: 'llm_empty_content' })
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      /** 工具调用 id → 分片序号（langchain 按 index 合并 tool_call_chunks）。 */
      const toolIndexes = new Map<string, number>()
      let toolCount = 0
      let text = ''

      const emit = (deltas: StreamDelta[]): ChatGenerationChunk[] => {
        const chunks: ChatGenerationChunk[] = []
        for (const delta of deltas) {
          switch (delta.kind) {
            case 'text':
              text += delta.text
              chunks.push(
                new ChatGenerationChunk({
                  text: delta.text,
                  message: new AIMessageChunk({ content: delta.text }),
                }),
              )
              break
            case 'thinking':
              chunks.push(
                new ChatGenerationChunk({
                  text: '',
                  message: new AIMessageChunk({
                    content: '',
                    additional_kwargs: { reasoning_content: delta.text },
                  }),
                }),
              )
              break
            case 'tool_start': {
              const index = toolIndexes.get(delta.id) ?? toolCount++
              toolIndexes.set(delta.id, index)
              chunks.push(
                new ChatGenerationChunk({
                  text: '',
                  message: new AIMessageChunk({
                    content: '',
                    tool_call_chunks: [{ name: delta.name, args: '', id: delta.id, index }],
                  }),
                }),
              )
              break
            }
            case 'tool_args': {
              const index = toolIndexes.get(delta.id) ?? toolCount++
              toolIndexes.set(delta.id, index)
              chunks.push(
                new ChatGenerationChunk({
                  text: '',
                  message: new AIMessageChunk({
                    content: '',
                    tool_call_chunks: [{ name: '', args: delta.argsDelta, index }],
                  }),
                }),
              )
              break
            }
            case 'usage':
              tokensIn = delta.tokensIn
              tokensOut = delta.tokensOut
              tokensCached = delta.tokensCached
              tokensReasoning = delta.tokensReasoning
              break
            case 'error':
              throw new LlmError(`上游返回错误：${delta.message}`, {
                retryable: true,
                code: 'llm_upstream',
              })
            case 'done':
              break
          }
        }
        return chunks
      }

      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        for (const chunk of emit(parser.push(decoder.decode(value, { stream: true })))) {
          yield chunk
          await runManager?.handleLLMNewToken(
            chunk.text,
            undefined,
            undefined,
            undefined,
            undefined,
            { chunk },
          )
        }
      }
      for (const chunk of emit(parser.flush())) {
        yield chunk
        await runManager?.handleLLMNewToken(
          chunk.text,
          undefined,
          undefined,
          undefined,
          undefined,
          { chunk },
        )
      }

      const summary = text.length > 0 ? text : `stream:${toolCount} tool_calls`
      await finishRun({
        runId,
        tokensIn,
        tokensOut,
        tokensCached,
        tokensReasoning,
        latencyMs: Date.now() - started,
        summary,
      })
      closed = true
      // 用量挂在最后一片上：langchain 从 chunk 的 usage_metadata 取 token 数。
      // 两支写开（exactOptionalPropertyTypes 下条件展开会带出 undefined）。
      const usage =
        tokensIn !== null || tokensOut !== null
          ? {
              input_tokens: tokensIn ?? 0,
              output_tokens: tokensOut ?? 0,
              total_tokens: (tokensIn ?? 0) + (tokensOut ?? 0),
            }
          : null
      yield new ChatGenerationChunk({
        text: '',
        message: usage
          ? new AIMessageChunk<StandardMessageStructure>({ content: '', usage_metadata: usage })
          : new AIMessageChunk({ content: '' }),
      })
    } catch (err) {
      // 读流中途被调用方取消（墙钟/停止请求）：reader.read() 抛的是裸 AbortError，
      // 按取消收口——不记成模型内部错误，也不触发冷却。
      const mapped =
        err instanceof LlmError
          ? err
          : options.signal?.aborted
            ? toFetchError(err, options.signal)
            : new LlmError(`模型调用失败：${(err as Error).message}`, {
                retryable: true,
                code: 'llm_internal',
              })
      await failRun({
        runId,
        code: mapped.code,
        message: mapped.message,
        tokensIn,
        tokensOut,
        tokensCached,
        tokensReasoning,
        latencyMs: Date.now() - started,
      }).catch(() => undefined)
      closed = true
      throw mapped
    } finally {
      // 消费方中途停止迭代也要收口记账：langchain 在分片之间查到 signal 已取消会
      // 直接抛、不经本层 catch——没有这一笔，ai_runs 就留一条永远 running 的孤儿行。
      if (!closed) {
        const canceled = options.signal?.aborted === true
        await failRun({
          runId,
          code: canceled ? 'llm_canceled' : 'llm_internal',
          message: canceled ? CALLER_CANCELED_MESSAGE : '模型流被提前关闭',
          tokensIn,
          tokensOut,
          tokensCached,
          tokensReasoning,
          latencyMs: Date.now() - started,
        }).catch(() => undefined)
      }
    }
  }

  private async callOpenai(
    channel: LlmChannel,
    messages: BaseMessage[],
    options: TrendCallOptions,
  ): Promise<WireCompletion> {
    const body = this.buildOpenaiBody(channel, messages, options)
    const adapter = adapterOf(channel.protocol)
    let res: Response
    try {
      res = await this.fetchImpl(adapter.endpoint(channel.baseUrl), {
        method: 'POST',
        headers: { ...adapter.headers(channel.apiKey), 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: requestSignal(this.timeoutMs, options.signal),
      })
    } catch (err) {
      throw toFetchError(err, options.signal)
    }
    const text = await res.text()
    throwForStatus(res.status, text)
    const payload = parseJsonPayload<{
      choices?: {
        message?: {
          content?: string | null
          /** DeepSeek R1 系兼容端的思考过程（部分端叫 reasoning）。 */
          reasoning_content?: string | null
          reasoning?: string | null
          tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[]
        }
      }[]
    }>(text)
    const message = payload.choices?.[0]?.message
    const content = typeof message?.content === 'string' ? message.content : ''
    const reasoning =
      typeof message?.reasoning_content === 'string' && message.reasoning_content.trim().length > 0
        ? message.reasoning_content
        : typeof message?.reasoning === 'string' && message.reasoning.trim().length > 0
          ? message.reasoning
          : null
    const toolCalls: WireToolCall[] = []
    for (const [index, raw] of (message?.tool_calls ?? []).entries()) {
      const name = raw.function?.name ?? ''
      if (!name) {
        throw new LlmError('工具调用缺少名称', { retryable: true, code: 'llm_bad_json' })
      }
      const rawArgs = raw.function?.arguments
      let args: Record<string, unknown> = {}
      if (rawArgs && rawArgs.trim().length > 0) {
        try {
          args = JSON.parse(rawArgs) as Record<string, unknown>
        } catch {
          throw new LlmError('工具参数不是合法 JSON', { retryable: true, code: 'llm_bad_json' })
        }
      }
      toolCalls.push({ id: raw.id ?? `call_${index}`, name, args })
    }
    if (content.length === 0 && toolCalls.length === 0) {
      // 空内容单列一个错误码：调用方要据此把这一轮当成「没有产出」消费掉，
      // 而不是当失败重试（同一段输入会被反复喂给模型）。
      throw new LlmError('模型返回空内容', { retryable: true, code: 'llm_empty_content' })
    }
    return {
      text: content,
      reasoning,
      toolCalls,
      ...adapter.parseUsage(payload),
    }
  }

  private async callAnthropic(
    channel: LlmChannel,
    messages: BaseMessage[],
    options: TrendCallOptions,
  ): Promise<WireCompletion> {
    const body = this.buildAnthropicBody(channel, messages, options)
    const adapter = adapterOf(channel.protocol)
    let res: Response
    try {
      res = await this.fetchImpl(adapter.endpoint(channel.baseUrl), {
        method: 'POST',
        headers: { ...adapter.headers(channel.apiKey), 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: requestSignal(this.timeoutMs, options.signal),
      })
    } catch (err) {
      throw toFetchError(err, options.signal)
    }
    const text = await res.text()
    throwForStatus(res.status, text)
    const payload = parseJsonPayload<{
      content?: { type?: string; text?: string; thinking?: string; id?: string; name?: string; input?: unknown }[]
      stop_reason?: string
      usage?: {
        input_tokens?: number
        output_tokens?: number
        cache_read_input_tokens?: number
        cache_creation_input_tokens?: number
      }
    }>(text)
    if (payload.stop_reason === 'max_tokens') {
      throw new LlmError('模型输出因 max_tokens 截断', { retryable: false, code: 'llm_truncated' })
    }
    const textParts: string[] = []
    const thinkingParts: string[] = []
    const toolCalls: WireToolCall[] = []
    let synthetic = 0
    for (const block of payload.content ?? []) {
      if (block.type === 'text' && typeof block.text === 'string') {
        textParts.push(block.text)
      } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
        thinkingParts.push(block.thinking)
      } else if (block.type === 'tool_use') {
        const name = block.name ?? ''
        if (!name) {
          throw new LlmError('工具调用缺少名称', { retryable: true, code: 'llm_bad_json' })
        }
        toolCalls.push({
          id: block.id ?? `call_${synthetic++}`,
          name,
          args: (block.input ?? {}) as Record<string, unknown>,
        })
      }
    }
    const content = textParts.join('')
    if (content.length === 0 && toolCalls.length === 0) {
      // 空内容单列一个错误码：调用方要据此把这一轮当成「没有产出」消费掉，
      // 而不是当失败重试（同一段输入会被反复喂给模型）。
      throw new LlmError('模型返回空内容', { retryable: true, code: 'llm_empty_content' })
    }
    return {
      text: content,
      reasoning: thinkingParts.length > 0 ? thinkingParts.join('\n') : null,
      toolCalls,
      ...adapter.parseUsage(payload),
    }
  }
}
