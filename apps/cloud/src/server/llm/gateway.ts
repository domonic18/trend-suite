import 'server-only'
import { z } from 'zod'
import { getEnv } from '@/env'
import { newId } from '@/server/lib/ids'
import { openSecret } from '@/server/lib/crypto'
import { findBinding, findDefaultModel, findModelById, type ModelRow } from '@/server/models/repo'
import { normalizeBaseUrl } from '@/server/models/service'
import { finishRun, failRun, startRun } from './ledger'
import { LlmError, type LlmChannel, type LlmPurpose } from './errors'
import { adapterOf, resolveLlmProtocol } from './protocol'
import type { StreamDelta } from './stream-parse'

/**
 * 课程生产 LLM 网关（arch/07 §9/§10）：按任务键解析绑定 → 双协议取 JSON →
 * schema 校验 → 记账走 ledger（不记 prompt 与产物正文，summary ≤8KB）。
 * 错误 {retryable, code} 可重试交队列退避；协议 wire 面在 protocol.ts 的适配器。
 */

/**
 * 模型调用超时（非流式，一次要读完整个响应体）。
 *
 * 推理型模型单次要吐 1 万～3 万 token，思考与正文共用 max_tokens 预算；
 * 上游吞吐波动很大（实测 79～266 tok/s），120s 会把健康的长输出砍成
 * llm_timeout——生产上因此白跑五轮。默认给到 300s，部署侧可用
 * LLM_TIMEOUT_MS 覆盖（毫秒，env.ts schema 集中校验）。
 */
function llmTimeoutMs(): number {
  return getEnv().LLM_TIMEOUT_MS
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

/** 多模态消息携带的图片（base64，adapter 按协议封装）。 */
export type LlmImage = { mediaType: 'image/jpeg' | 'image/png'; base64: string }

/** 任务键 → 主模型条目；无绑定时回落该用途的默认条目（迭代 4 再做主备切换）。
 *  bindingTask：本任务无绑定时先回落到该任务的绑定（如互动实验创意回落节制作 Agent），再回落默认条目。 */
export async function resolveTaskChannel(
  task: string,
  purpose: LlmPurpose,
  bindingTask?: string,
): Promise<LlmChannel> {
  const binding =
    (await findBinding(task)) ??
    (bindingTask && bindingTask !== task ? await findBinding(bindingTask) : null)
  const row: ModelRow | null = binding
    ? await findModelById(binding.primary_model_id)
    : await findDefaultModel(purpose)
  if (!row) {
    throw new LlmError(`任务 ${task} 未绑定模型`, { retryable: false, code: 'model_not_configured' })
  }
  if (row.status === 'disabled') {
    throw new LlmError(`任务 ${task} 绑定的模型已禁用`, { retryable: false, code: 'model_not_configured' })
  }
  const apiKey = openSecret(row.api_key_enc)
  if (!apiKey || !row.base_url) {
    throw new LlmError(`任务 ${task} 绑定的模型密钥或 Base URL 缺失`, {
      retryable: false,
      code: 'model_not_configured',
    })
  }
  return {
    modelId: row.id,
    model: row.model,
    provider: row.provider,
    protocol: resolveLlmProtocol(row.protocol),
    baseUrl: normalizeBaseUrl(row.base_url),
    apiKey,
  }
}

/** 一次模型调用的报文输入：jsonMode 缺省 true（JSON 任务）；纯文本产出（互动实验 HTML）显式传 false。 */
type LlmCallInput = {
  system: string
  user: string
  maxTokens: number
  images?: LlmImage[] | undefined
  jsonMode?: boolean | undefined
  temperature?: number | undefined
  /** 单次调用超时覆盖（毫秒）：缺省用全局 LLM_TIMEOUT_MS；长产出任务（如创意槽位）自带档位。 */
  timeoutMs?: number | undefined
}

type RawCompletion = {
  text: string
  tokensIn: number | null
  tokensOut: number | null
  tokensCached: number | null
  tokensReasoning: number | null
  /** 流式调用才有：思考累计字符、首字时延与上游停止原因（遥测进 ai_runs.summary，排障不用再探针）。 */
  thinkingChars?: number | null
  stopReason?: string | null
  firstTextMs?: number | null
}

function upstreamSnippet(text: string): string {
  return text.replace(/\s+/g, ' ').slice(0, 200)
}

function openaiBody(channel: LlmChannel, input: LlmCallInput, options: { stream: boolean }): Record<string, unknown> {
  const userContent =
    input.images && input.images.length > 0
      ? [
          { type: 'text', text: input.user },
          ...input.images.map((image) => ({
            type: 'image_url',
            image_url: { url: `data:${image.mediaType};base64,${image.base64}` },
          })),
        ]
      : input.user
  const body: Record<string, unknown> = {
    model: channel.model,
    max_tokens: input.maxTokens,
    temperature: input.temperature ?? 0.2,
    messages: [
      { role: 'system', content: input.system },
      { role: 'user', content: userContent },
    ],
    ...(options.stream ? { stream: true } : {}),
  }
  if (input.jsonMode !== false) body.response_format = { type: 'json_object' }
  return body
}

function anthropicBody(channel: LlmChannel, input: LlmCallInput, options: { stream: boolean }): Record<string, unknown> {
  return {
    model: channel.model,
    max_tokens: input.maxTokens,
    temperature: input.temperature ?? 0.2,
    system: input.system,
    messages: [
      {
        role: 'user',
        content: [
          ...(input.images ?? []).map((image) => ({
            type: 'image',
            source: { type: 'base64', media_type: image.mediaType, data: image.base64 },
          })),
          { type: 'text', text: input.user },
        ],
      },
    ],
    ...(options.stream ? { stream: true } : {}),
  }
}

/** 请求面组装：URL / 头走协议适配器，体由各协议的 body 构造器出。 */
function buildRequest(
  channel: LlmChannel,
  input: LlmCallInput,
  options: { stream: boolean },
): { url: string; headers: Record<string, string>; body: Record<string, unknown> } {
  const adapter = adapterOf(channel.protocol)
  return {
    url: adapter.endpoint(channel.baseUrl),
    headers: { ...adapter.headers(channel.apiKey), 'content-type': 'application/json' },
    body:
      channel.protocol === 'anthropic'
        ? anthropicBody(channel, input, options)
        : openaiBody(channel, input, options),
  }
}

/** 非流式上游调用：超时/连接/状态码/截断/空内容统一在此归一成 LlmError。 */
async function callUpstream(
  channel: LlmChannel,
  input: LlmCallInput,
  fetchImpl: FetchLike,
): Promise<RawCompletion> {
  const req = buildRequest(channel, input, { stream: false })
  let res: Response
  try {
    res = await fetchImpl(req.url, {
      method: 'POST',
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(input.timeoutMs ?? llmTimeoutMs()),
    })
  } catch (err) {
    if ((err as Error).name === 'TimeoutError' || (err as Error).name === 'AbortError') {
      throw new LlmError('模型调用超时', { retryable: true, code: 'llm_timeout' })
    }
    throw new LlmError(`模型连接失败：${(err as Error).message}`, {
      retryable: true,
      code: 'llm_network',
    })
  }
  const text = await res.text()
  if (res.status === 429 || res.status >= 500) {
    throw new LlmError(`上游返回 ${res.status}：${upstreamSnippet(text)}`, {
      retryable: true,
      code: 'llm_upstream',
    })
  }
  if (res.status < 200 || res.status >= 300) {
    throw new LlmError(`上游返回 ${res.status}：${upstreamSnippet(text)}`, {
      retryable: false,
      code: 'llm_upstream',
    })
  }
  const payload: unknown = JSON.parse(text)
  const adapter = adapterOf(channel.protocol)
  const usage = adapter.parseUsage(payload)
  if (adapter.isTruncated(payload)) {
    throw new LlmError(`模型输出因 max_tokens 截断${input.jsonMode === false ? '' : '，JSON 不完整'}`, {
      retryable: true,
      code: 'llm_truncated',
      ...usage,
    })
  }
  const content = adapter.textOf(payload)
  if (content.length === 0) {
    throw new LlmError('模型返回空内容', { retryable: true, code: 'llm_bad_json' })
  }
  return { text: content, ...usage }
}

/** 流式守卫（arch/06 §12）：思考或正文超限即提前中止，不等整段响应写完。 */
type StreamGuard = {
  /** 正文未开始时，思考累计字符超过它就中止——健康思考实测 ~6.8 万字符，失控推演 >9 万。 */
  thinkingMaxChars?: number | undefined
  /** 正文累计字节超过它就中止（与落库侧 ARTIFACT_MAX_BYTES 同值，提前止损）。 */
  textMaxBytes?: number | undefined
}

/**
 * 纯文本流式调用：复用对话流的 SSE 解析器，边收边守。非流式通道拿不到中途信号，
 * 思考跑飞只能陪跑到超时——强制思考的创意模型会在思考里起草代码烧完输出预算，
 * 这里在「正文未开始 + 思考超限」或「正文超限」时主动断流。
 */
async function streamText(
  channel: LlmChannel,
  input: LlmCallInput,
  fetchImpl: FetchLike,
  guard: StreamGuard,
  options: { onText?: (delta: string) => void; signal?: AbortSignal } = {},
): Promise<RawCompletion> {
  if (options.signal?.aborted) {
    throw new LlmError('模型调用已取消（调用方断开）', { retryable: false, code: 'llm_canceled' })
  }
  const adapter = adapterOf(channel.protocol)
  const parser = adapter.createStreamParser()
  const req = buildRequest(channel, input, { stream: true })
  const controller = new AbortController()
  let timedOut = false
  let canceled = false
  const startedAt = Date.now()
  const onCallerAbort = (): void => {
    canceled = true
    controller.abort()
  }
  options.signal?.addEventListener('abort', onCallerAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, input.timeoutMs ?? llmTimeoutMs())
  const raw: RawCompletion = {
    text: '',
    tokensIn: null,
    tokensOut: null,
    tokensCached: null,
    tokensReasoning: null,
    thinkingChars: 0,
    stopReason: null,
    firstTextMs: null,
  }
  let textBytes = 0
  let overflow: 'thinking' | 'text' | null = null
  const apply = (delta: StreamDelta): void => {
    switch (delta.kind) {
      case 'text':
        if (raw.firstTextMs === null) raw.firstTextMs = Date.now() - startedAt
        raw.text += delta.text
        textBytes += Buffer.byteLength(delta.text, 'utf8')
        options.onText?.(delta.text)
        return
      case 'thinking':
        raw.thinkingChars = (raw.thinkingChars ?? 0) + delta.text.length
        return
      case 'usage':
        raw.tokensIn = delta.tokensIn
        raw.tokensOut = delta.tokensOut
        raw.tokensCached = delta.tokensCached
        raw.tokensReasoning = delta.tokensReasoning
        return
      case 'done':
        raw.stopReason = delta.stopReason
        return
      case 'error':
        throw new LlmError(`上游流式返回错误：${delta.message}`, { retryable: true, code: 'llm_upstream' })
      default:
        return
    }
  }
  try {
    let res: Response
    try {
      res = await fetchImpl(req.url, {
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal: controller.signal,
      })
    } catch (err) {
      throw new LlmError(timedOut ? '模型调用超时' : `模型连接失败：${(err as Error).message}`, {
        retryable: true,
        code: timedOut ? 'llm_timeout' : 'llm_network',
      })
    }
    if (res.status < 200 || res.status >= 300) {
      throw new LlmError(`上游返回 ${res.status}：${upstreamSnippet(await res.text())}`, {
        retryable: res.status === 429 || res.status >= 500,
        code: 'llm_upstream',
      })
    }
    if (res.body === null) {
      throw new LlmError('上游返回空流', { retryable: true, code: 'llm_upstream' })
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    while (overflow === null) {
      const { done, value } = await reader.read()
      if (done) break
      for (const delta of parser.push(decoder.decode(value, { stream: true }))) {
        apply(delta)
        if (
          raw.text.length === 0 &&
          guard.thinkingMaxChars !== undefined &&
          (raw.thinkingChars ?? 0) > guard.thinkingMaxChars
        ) {
          overflow = 'thinking'
          break
        }
        if (guard.textMaxBytes !== undefined && textBytes > guard.textMaxBytes) {
          overflow = 'text'
          break
        }
      }
    }
    if (overflow !== null) {
      controller.abort()
      reader.cancel().catch(() => undefined)
    } else {
      for (const delta of parser.flush()) apply(delta)
    }
  } catch (err) {
    if (err instanceof LlmError) throw err
    if (canceled) {
      throw new LlmError('模型调用已取消（调用方断开）', { retryable: false, code: 'llm_canceled' })
    }
    throw new LlmError(timedOut ? '模型调用超时' : `模型连接失败：${(err as Error).message}`, {
      retryable: true,
      code: timedOut ? 'llm_timeout' : 'llm_network',
    })
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onCallerAbort)
  }
  const tokens = {
    tokensIn: raw.tokensIn,
    tokensOut: raw.tokensOut,
    tokensCached: raw.tokensCached,
    tokensReasoning: raw.tokensReasoning,
  }
  if (canceled) {
    throw new LlmError('模型调用已取消（调用方断开）', {
      retryable: false,
      code: 'llm_canceled',
      ...tokens,
    })
  }
  if (overflow === 'thinking') {
    throw new LlmError(`思考 ${raw.thinkingChars} 字符仍无正文（上限 ${guard.thinkingMaxChars}），提前中止`, {
      retryable: true,
      code: 'llm_thinking_overflow',
      ...tokens,
    })
  }
  if (overflow === 'text') {
    throw new LlmError(`正文超 ${guard.textMaxBytes} 字节，提前中止`, {
      retryable: true,
      code: 'llm_text_overflow',
      ...tokens,
    })
  }
  // 停止原因两协议各叫各的：openai length / anthropic max_tokens，都按截断收口。
  if (raw.stopReason === 'max_tokens' || raw.stopReason === 'length') {
    throw new LlmError(`模型输出因 max_tokens 截断（思考 ${raw.thinkingChars ?? 0} 字符）`, {
      retryable: true,
      code: 'llm_truncated',
      ...tokens,
    })
  }
  if (raw.text.length === 0) {
    throw new LlmError('模型返回空内容', { retryable: true, code: 'llm_bad_json' })
  }
  return raw
}

/**
 * 记账骨架：起 run → 调上游 → 转换 → 成功记 tokens/时延/摘要，失败记错误码与已花用量。
 * 调用前先解析通道（配置缺失不建 run 行，与「未绑定模型」同口径）。
 */
async function runAccounted<T>(input: {
  task: string
  refType: string
  refId: string
  channel: LlmChannel
  source?: 'producer' | 'student_qa'
  call: (fetchImpl: FetchLike) => Promise<RawCompletion>
  transform: (raw: RawCompletion) => T
  summarize: (data: T) => string
  /** 阶段标记（outline / draft / artifact…）：写进 ai_runs.summary 前缀，供工作台按阶段归类调用。 */
  phase?: string | undefined
  fetchImpl?: FetchLike | undefined
}): Promise<{ data: T; runId: string }> {
  const runId = newId('aiRun')
  await startRun({
    task: input.task,
    refType: input.refType,
    refId: input.refId,
    channel: input.channel,
    runId,
    ...(input.source === undefined ? {} : { source: input.source }),
  })

  const started = Date.now()
  const prefix = input.phase ? `${input.phase}: ` : ''
  try {
    const fetchImpl = input.fetchImpl ?? ((url: string, init: RequestInit) => fetch(url, init))
    const raw = await input.call(fetchImpl)
    const data = input.transform(raw)

    const latencyMs = Date.now() - started
    await finishRun({
      runId,
      tokensIn: raw.tokensIn,
      tokensOut: raw.tokensOut,
      tokensCached: raw.tokensCached,
      tokensReasoning: raw.tokensReasoning,
      latencyMs,
      summary: prefix + input.summarize(data),
    })
    return { data, runId }
  } catch (err) {
    const isLlm = err instanceof LlmError
    await failRun({
      runId,
      code: prefix + (isLlm ? err.code : 'llm_internal'),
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
 * 任务级 JSON 调用：解析绑定 → 双协议取文本 → JSON.parse → schema 校验，
 * 全程记账 ai_runs（succeeded 记 tokens/时延/摘要；failed 记错误码）。
 * 本迭代 source 固定 producer（生产侧调用，arch/07 §10 口径）。
 */
export async function runLlmJson<T>(input: {
  task: string
  purpose: LlmPurpose
  refType: string
  refId: string
  /** 用量通道（arch/07 §10）：学员问答传 'student_qa'，缺省为教师生产。 */
  source?: 'producer' | 'student_qa'
  system: string
  user: string
  maxTokens: number
  images?: LlmImage[]
  schema: z.ZodType<T, z.ZodTypeDef, unknown>
  summarize?: (data: T) => string
  /** 阶段标记（outline / draft…）：写进 ai_runs.summary 前缀，供工作台按阶段归类调用。 */
  phase?: string
  fetchImpl?: FetchLike
}): Promise<{ data: T; runId: string }> {
  const channel = await resolveTaskChannel(input.task, input.purpose)
  return runAccounted({
    task: input.task,
    refType: input.refType,
    refId: input.refId,
    channel,
    ...(input.source === undefined ? {} : { source: input.source }),
    phase: input.phase,
    fetchImpl: input.fetchImpl,
    call: (fetchImpl) => callUpstream(channel, input, fetchImpl),
    transform: (raw) => {
      let parsed: unknown
      try {
        parsed = JSON.parse(raw.text)
      } catch {
        throw new LlmError('模型输出不是合法 JSON', { retryable: true, code: 'llm_bad_json' })
      }
      const result = input.schema.safeParse(parsed)
      if (!result.success) {
        throw new LlmError(`模型输出不符合约定结构：${result.error.message.slice(0, 200)}`, {
          retryable: true,
          code: 'llm_schema',
        })
      }
      return result.data
    },
    summarize: (data) => (input.summarize ? input.summarize(data) : 'ok'),
  })
}

/**
 * 任务级纯文本调用（互动实验 HTML 的创意槽位）：不发 response_format、不解析 JSON，
 * 产出原样返回；截断仍是 llm_truncated（可重试）。bindingTask：本任务无绑定时先回落
 * 到该任务的绑定（创意槽位默认回落节制作 Agent），再回落默认条目。
 */
export async function runLlmText(input: {
  task: string
  purpose: LlmPurpose
  bindingTask?: string
  refType: string
  refId: string
  /** 用量通道（arch/07 §10）：学员问答传 'student_qa'，缺省为教师生产。 */
  source?: 'producer' | 'student_qa'
  system: string
  user: string
  maxTokens: number
  temperature?: number
  /** 单次调用超时覆盖（毫秒）：缺省全局 LLM_TIMEOUT_MS。 */
  timeoutMs?: number
  /** 阶段标记：写进 ai_runs.summary 前缀，供工作台按阶段归类调用。 */
  phase?: string
  fetchImpl?: FetchLike
}): Promise<{ text: string; runId: string }> {
  const channel = await resolveTaskChannel(input.task, input.purpose, input.bindingTask)
  const callInput: LlmCallInput = {
    system: input.system,
    user: input.user,
    maxTokens: input.maxTokens,
    jsonMode: false,
    ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
  }
  const { data, runId } = await runAccounted({
    task: input.task,
    refType: input.refType,
    refId: input.refId,
    channel,
    ...(input.source === undefined ? {} : { source: input.source }),
    phase: input.phase,
    fetchImpl: input.fetchImpl,
    call: (fetchImpl) => callUpstream(channel, callInput, fetchImpl),
    transform: (raw) => raw.text,
    summarize: (text) => `${text.length} 字符`,
  })
  return { text: data, runId }
}

/**
 * 任务级纯文本流式调用（互动实验创意槽位）：与 runLlmText 同一记账口径，但边收边守——
 * 思考超 thinkingMaxChars（正文未开始）或正文超 textMaxBytes 即提前中止，错误码
 * llm_thinking_overflow / llm_text_overflow；思考字符与停止原因进 ai_runs.summary。
 */
export async function runLlmTextStream(input: {
  task: string
  purpose: LlmPurpose
  bindingTask?: string
  refType: string
  refId: string
  /** 用量通道（arch/07 §10）：学员问答传 'student_qa'，缺省为教师生产。 */
  source?: 'producer' | 'student_qa'
  system: string
  user: string
  maxTokens: number
  temperature?: number
  timeoutMs?: number
  /** 思考字符上限：正文未开始时超过即中止（llm_thinking_overflow）。 */
  thinkingMaxChars?: number
  /** 正文字节上限：超过即中止（llm_text_overflow）。 */
  textMaxBytes?: number
  /** 正文增量回调（边收边推，供 SSE 问答等流式消费方）；只收正文，不含思考。 */
  onText?: (delta: string) => void
  /** 调用方取消信号：断开即中止上游并记 llm_canceled（不重试、不算成功）。 */
  signal?: AbortSignal
  phase?: string
  fetchImpl?: FetchLike
}): Promise<{ text: string; runId: string }> {
  const channel = await resolveTaskChannel(input.task, input.purpose, input.bindingTask)
  const callInput: LlmCallInput = {
    system: input.system,
    user: input.user,
    maxTokens: input.maxTokens,
    jsonMode: false,
    ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
  }
  const guard: StreamGuard = {
    ...(input.thinkingMaxChars !== undefined ? { thinkingMaxChars: input.thinkingMaxChars } : {}),
    ...(input.textMaxBytes !== undefined ? { textMaxBytes: input.textMaxBytes } : {}),
  }
  const options: { onText?: (delta: string) => void; signal?: AbortSignal } = {
    ...(input.onText === undefined ? {} : { onText: input.onText }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  }
  const { data, runId } = await runAccounted({
    task: input.task,
    refType: input.refType,
    refId: input.refId,
    channel,
    ...(input.source === undefined ? {} : { source: input.source }),
    phase: input.phase,
    fetchImpl: input.fetchImpl,
    call: (fetchImpl) => streamText(channel, callInput, fetchImpl, guard, options),
    transform: (raw) => raw,
    summarize: (raw) =>
      `${raw.text.length} 字符（思考 ${raw.thinkingChars ?? 0} 字符）首字 ${raw.firstTextMs ?? '-'}ms`,
  })
  return { text: data.text, runId }
}
