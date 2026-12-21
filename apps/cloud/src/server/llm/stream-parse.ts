/**
 * 上游流式响应解析（arch/08 §3 流式口径）。
 *
 * 只做一件事：把厂商的 SSE 字节流拆成**语义增量**——正文、思考、工具调用、
 * 用量。两个协议各一个解析器，吐出的形状一致，便于单测。
 *
 * 为什么抽成纯函数：流解析是最容易错位的一层——上游换行风格、分片边界、
 * 工具参数分片，任何一处不对都表现为「对话静默停更」或「工具调用凭空消失」，
 * 而这类故障在集成环境里极难定位。
 */

/** 一段语义增量。 */
export type StreamDelta =
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string }
  /** 工具调用已发起（名字与 id 到齐）。 */
  | { kind: 'tool_start'; id: string; name: string }
  /** 工具参数的一段（JSON 文本片段，按序拼起来才是完整参数）。 */
  | { kind: 'tool_args'; id: string; argsDelta: string }
  /** 用量帧；cached/reasoning 是 in/out 总量的细分（arch/07 §9.1），厂商没给为 null。 */
  | {
      kind: 'usage'
      tokensIn: number | null
      tokensOut: number | null
      tokensCached: number | null
      tokensReasoning: number | null
    }
  | { kind: 'done'; stopReason: string | null }
  /** 上游明确报错（流里带 error 事件）。 */
  | { kind: 'error'; message: string }

/** 增量解析器：喂字节进去，吐出增量。 */
export type StreamParser = {
  push: (chunk: string) => StreamDelta[]
  /** 流结束时冲刷残余（上游可能不带尾部分隔符）。 */
  flush: () => StreamDelta[]
}

// ------------------------------------------------------------------ SSE 帧

type ServerFrame = { event: string | null; data: string }

/**
 * 归一化行结束符。末尾孤立的 \r 可能是 \r\n 的前半截——留给下一块，
 * 别急着当成行结束（否则 \r\n 会被切成两个空行）。
 */
function normalizeLineEndings(buffer: string): string {
  const endsWithCr = buffer.endsWith('\r')
  const body = endsWithCr ? buffer.slice(0, -1) : buffer
  const normalized = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  return endsWithCr ? `${normalized}\r` : normalized
}

/** 单帧解析：注释行（心跳）与空行忽略；无 data 的帧不算帧。 */
function parseFrame(block: string): ServerFrame | null {
  let event: string | null = null
  const data: string[] = []
  for (const line of block.split('\n')) {
    if (line === '' || line.startsWith(':')) continue
    const colon = line.indexOf(':')
    const field = colon < 0 ? line : line.slice(0, colon)
    let value = colon < 0 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1) // 规范：冒号后的一个空格不算内容
    if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }
  if (data.length === 0) return null
  return { event, data: data.join('\n') }
}

/** 从缓冲区切出完整帧；rest 是还没收全的尾巴（下次连同新数据再切）。 */
function splitFrames(buffer: string): { frames: ServerFrame[]; rest: string } {
  const blocks = normalizeLineEndings(buffer).split('\n\n')
  const rest = blocks.pop() ?? ''
  const frames: ServerFrame[] = []
  for (const block of blocks) {
    const frame = parseFrame(block)
    if (frame) frames.push(frame)
  }
  return { frames, rest }
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

type AnthropicUsage = {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

/** Anthropic 缓存细分 = 读命中 + 写入（两者都是输入侧的缓存计量）。流式与非流式共用。 */
export function anthropicCached(usage: AnthropicUsage | undefined): number | null {
  const read = usage?.cache_read_input_tokens
  const create = usage?.cache_creation_input_tokens
  const parts = [read, create].filter((v): v is number => typeof v === 'number')
  return parts.length > 0 ? parts.reduce((sum, v) => sum + v, 0) : null
}

export type OpenaiUsage = {
  prompt_tokens?: number
  completion_tokens?: number
  /** DeepSeek 兼容端点的缓存命口径（与 OpenAI 的 prompt_tokens_details 并存一家只给其一）。 */
  prompt_cache_hit_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number }
  completion_tokens_details?: { reasoning_tokens?: number }
}

export function openaiCached(usage: OpenaiUsage | undefined): number | null {
  const details = usage?.prompt_tokens_details?.cached_tokens
  if (typeof details === 'number') return details
  return typeof usage?.prompt_cache_hit_tokens === 'number' ? usage.prompt_cache_hit_tokens : null
}

export function openaiReasoning(usage: OpenaiUsage | undefined): number | null {
  const tokens = usage?.completion_tokens_details?.reasoning_tokens
  return typeof tokens === 'number' ? tokens : null
}

// ------------------------------------------------------------------ anthropic

/**
 * anthropic 协议解析（MiniMax 的 anthropic 兼容端点走这条）。
 *
 * 帧序：`message_start` → `content_block_start` → `content_block_delta`* →
 * `content_block_stop` → `message_delta` → `message_stop`。
 * 思考是独立的 content block：`delta.type='thinking'`。
 */
export function createAnthropicStreamParser(): StreamParser {
  let buffer = ''
  /** content_block index → 工具调用 id（input_json_delta 只带 index）。 */
  const toolIds = new Map<number, string>()
  let tokensIn: number | null = null
  let tokensOut: number | null = null
  let tokensCached: number | null = null
  let stopReason: string | null = null

  const handle = (frame: ServerFrame): StreamDelta[] => {
    const payload = parseJson(frame.data)
    if (!payload) return []
    const type = typeof payload.type === 'string' ? payload.type : frame.event ?? ''
    switch (type) {
      case 'message_start': {
        const message = payload.message as { usage?: AnthropicUsage } | undefined
        if (typeof message?.usage?.input_tokens === 'number') tokensIn = message.usage.input_tokens
        const cached = anthropicCached(message?.usage)
        if (cached !== null) tokensCached = cached
        return []
      }
      case 'content_block_start': {
        const block = payload.content_block as
          | { type?: string; id?: string; name?: string }
          | undefined
        const index = typeof payload.index === 'number' ? payload.index : 0
        if (block?.type === 'tool_use' && block.id && block.name) {
          toolIds.set(index, block.id)
          return [{ kind: 'tool_start', id: block.id, name: block.name }]
        }
        return []
      }
      case 'content_block_delta': {
        // delta.type 兼容两种写法：Anthropic 官方是 text_delta / thinking_delta，
        // 部分兼容端点发 text / thinking——只认一种就会把正文或思考整段吞掉。
        const delta = payload.delta as
          | { type?: string; text?: string; thinking?: string; partial_json?: string }
          | undefined
        if (!delta) return []
        if (
          (delta.type === 'text_delta' || delta.type === 'text') &&
          typeof delta.text === 'string' &&
          delta.text.length > 0
        ) {
          return [{ kind: 'text', text: delta.text }]
        }
        if (
          (delta.type === 'thinking_delta' || delta.type === 'thinking') &&
          typeof delta.thinking === 'string' &&
          delta.thinking.length > 0
        ) {
          return [{ kind: 'thinking', text: delta.thinking }]
        }
        if (
          delta.type === 'input_json_delta' &&
          typeof delta.partial_json === 'string' &&
          delta.partial_json.length > 0
        ) {
          const index = typeof payload.index === 'number' ? payload.index : 0
          const id = toolIds.get(index) ?? `call_${index}`
          return [{ kind: 'tool_args', id, argsDelta: delta.partial_json }]
        }
        return []
      }
      case 'message_delta': {
        // 收尾帧会带最终 usage：output_tokens 是累计输出，input_tokens 是最终
        // 输入计数（message_start 里的可能只是首片估算）——以收尾帧为准。
        const usage = payload.usage as AnthropicUsage | undefined
        if (typeof usage?.input_tokens === 'number' && usage.input_tokens > 0) tokensIn = usage.input_tokens
        if (typeof usage?.output_tokens === 'number') tokensOut = usage.output_tokens
        const cached = anthropicCached(usage)
        if (cached !== null) tokensCached = cached
        const delta = payload.delta as { stop_reason?: string } | undefined
        if (typeof delta?.stop_reason === 'string') stopReason = delta.stop_reason
        return tokensIn !== null || tokensOut !== null
          ? [{ kind: 'usage', tokensIn, tokensOut, tokensCached, tokensReasoning: null }]
          : []
      }
      case 'message_stop':
        return [{ kind: 'done', stopReason }]
      case 'error': {
        const error = payload.error as { message?: string } | undefined
        return [{ kind: 'error', message: error?.message ?? '上游返回错误' }]
      }
      default:
        return []
    }
  }

  return {
    push(chunk: string): StreamDelta[] {
      buffer += chunk
      const { frames, rest } = splitFrames(buffer)
      buffer = rest
      return frames.flatMap(handle)
    },
    flush(): StreamDelta[] {
      const tail = buffer.trim()
      buffer = ''
      if (tail.length === 0) return []
      return handle(parseFrame(tail) ?? { event: null, data: '' })
    },
  }
}

// ------------------------------------------------------------------ openai

/**
 * openai 协议解析。
 *
 * 正文在 `choices[0].delta.content`，思考在 `delta.reasoning_content`
 * （DeepSeek R1 系兼容端点，也叫 `reasoning`），工具调用在
 * `delta.tool_calls[]`——首片带 id 与名字，后续片只带参数片段，
 * 按 `index` 归并。`[DONE]` 是结束哨兵。
 */
export function createOpenaiStreamParser(): StreamParser {
  let buffer = ''
  /** tool_calls 的 index → 调用 id。 */
  const toolIds = new Map<number, string>()
  let tokensIn: number | null = null
  let tokensOut: number | null = null
  let tokensCached: number | null = null
  let tokensReasoning: number | null = null
  let stopReason: string | null = null

  const handle = (frame: ServerFrame): StreamDelta[] => {
    const raw = frame.data.trim()
    if (raw === '[DONE]') return [{ kind: 'done', stopReason }]
    const payload = parseJson(raw)
    if (!payload) return []
    const deltas: StreamDelta[] = []
    const usage = payload.usage as OpenaiUsage | undefined
    if (typeof usage?.prompt_tokens === 'number') tokensIn = usage.prompt_tokens
    if (typeof usage?.completion_tokens === 'number') tokensOut = usage.completion_tokens
    const cached = openaiCached(usage)
    if (cached !== null) tokensCached = cached
    const reasoningTokens = openaiReasoning(usage)
    if (reasoningTokens !== null) tokensReasoning = reasoningTokens

    const choice = (payload.choices as
      | { delta?: Record<string, unknown>; finish_reason?: string | null }[]
      | undefined)?.[0]
    const delta = choice?.delta
    if (choice?.finish_reason) stopReason = choice.finish_reason
    const usageDelta: StreamDelta = {
      kind: 'usage',
      tokensIn,
      tokensOut,
      tokensCached,
      tokensReasoning,
    }
    if (!delta) return usage ? [usageDelta] : deltas

    const content = delta.content
    if (typeof content === 'string' && content.length > 0) {
      deltas.push({ kind: 'text', text: content })
    }
    const reasoning = delta.reasoning_content ?? delta.reasoning
    if (typeof reasoning === 'string' && reasoning.length > 0) {
      deltas.push({ kind: 'thinking', text: reasoning })
    }
    const calls = delta.tool_calls as
      | { index?: number; id?: string; function?: { name?: string; arguments?: string } }[]
      | undefined
    for (const call of calls ?? []) {
      const index = typeof call.index === 'number' ? call.index : 0
      if (call.id) toolIds.set(index, call.id)
      const id = toolIds.get(index) ?? `call_${index}`
      if (call.function?.name) {
        deltas.push({ kind: 'tool_start', id, name: call.function.name })
      }
      const args = call.function?.arguments
      if (typeof args === 'string' && args.length > 0) {
        deltas.push({ kind: 'tool_args', id, argsDelta: args })
      }
    }
    if (usage) deltas.push(usageDelta)
    return deltas
  }

  return {
    push(chunk: string): StreamDelta[] {
      buffer += chunk
      const { frames, rest } = splitFrames(buffer)
      buffer = rest
      return frames.flatMap(handle)
    },
    flush(): StreamDelta[] {
      const tail = buffer.trim()
      buffer = ''
      if (tail.length === 0) return []
      return handle(parseFrame(tail) ?? { event: null, data: '' })
    },
  }
}
