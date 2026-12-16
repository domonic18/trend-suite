import 'server-only'
import { z } from 'zod'
import { query, queryOne } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { openSecret } from '@/server/lib/crypto'
import { findBinding, findDefaultModel, findModelById, type ModelRow } from '@/server/models/repo'
import { normalizeBaseUrl } from '@/server/models/service'
import { anthropicCached, openaiCached, openaiReasoning, type OpenaiUsage } from '@/server/models/stream-parse'

/**
 * 课程生产 LLM 通道（arch/07 §9/§10）：按任务键解析绑定 → openai/anthropic
 * 双协议取 JSON → schema 校验 → ai_runs / ai_usage_events 记账（不记 prompt
 * 与产物正文，summary ≤8KB）。错误 {retryable, code} 仿 AsrError，可重试交队列退避。
 */

/**
 * 模型调用超时（非流式，一次要读完整个响应体）。
 *
 * 推理型模型单次要吐 1 万～3 万 token，思考与正文共用 max_tokens 预算；
 * 上游吞吐波动很大（实测 79～266 tok/s），120s 会把健康的长输出砍成
 * llm_timeout——生产上因此白跑五轮。默认给到 300s，部署侧可用
 * LLM_TIMEOUT_MS 覆盖（毫秒）。
 */
const LLM_TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS ?? 300_000)
const SUMMARY_MAX_BYTES = 8 * 1024

export type LlmPurpose = 'llm' | 'vlm' | 'image'

export class LlmError extends Error {
  /** true = 可重试（网络/超时/429/5xx/坏 JSON/截断）；false = 终态失败（配置缺失、schema 不符）。 */
  readonly retryable: boolean
  readonly code: string
  /** 上游已返回时的用量（失败调用也要入台账，否则重试的花费不可见）。 */
  readonly tokensIn: number | null
  readonly tokensOut: number | null
  readonly tokensCached: number | null
  readonly tokensReasoning: number | null

  constructor(
    message: string,
    options: {
      retryable: boolean
      code: string
      tokensIn?: number | null
      tokensOut?: number | null
      tokensCached?: number | null
      tokensReasoning?: number | null
    },
  ) {
    super(message)
    this.name = 'LlmError'
    this.retryable = options.retryable
    this.code = options.code
    this.tokensIn = options.tokensIn ?? null
    this.tokensOut = options.tokensOut ?? null
    this.tokensCached = options.tokensCached ?? null
    this.tokensReasoning = options.tokensReasoning ?? null
  }
}

export type LlmChannel = {
  modelId: string
  model: string
  provider: string
  protocol: 'openai' | 'anthropic'
  baseUrl: string
  apiKey: string
}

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
    protocol: row.protocol === 'anthropic' ? 'anthropic' : 'openai',
    baseUrl: normalizeBaseUrl(row.base_url),
    apiKey,
  }
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

/** 多模态消息携带的图片（base64，adapter 按协议封装）。 */
export type LlmImage = { mediaType: 'image/jpeg' | 'image/png'; base64: string }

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
}

function upstreamSnippet(text: string): string {
  return text.replace(/\s+/g, ' ').slice(0, 200)
}

async function callOpenai(
  channel: LlmChannel,
  input: LlmCallInput,
  fetchImpl: FetchLike,
): Promise<RawCompletion> {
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
  }
  if (input.jsonMode !== false) body.response_format = { type: 'json_object' }
  let res: Response
  try {
    res = await fetchImpl(`${channel.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${channel.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(input.timeoutMs ?? LLM_TIMEOUT_MS),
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
  const payload = JSON.parse(text) as {
    choices?: { message?: { content?: string }; finish_reason?: string }[]
    usage?: OpenaiUsage
  }
  const tokensIn = payload.usage?.prompt_tokens ?? null
  const tokensOut = payload.usage?.completion_tokens ?? null
  const tokensCached = openaiCached(payload.usage)
  const tokensReasoning = openaiReasoning(payload.usage)
  if (payload.choices?.[0]?.finish_reason === 'length') {
    throw new LlmError(`模型输出因 max_tokens 截断${input.jsonMode === false ? '' : '，JSON 不完整'}`, {
      retryable: true,
      code: 'llm_truncated',
      tokensIn,
      tokensOut,
      tokensCached,
      tokensReasoning,
    })
  }
  const content = payload.choices?.[0]?.message?.content
  if (typeof content !== 'string' || content.length === 0) {
    throw new LlmError('模型返回空内容', { retryable: true, code: 'llm_bad_json' })
  }
  return {
    text: content,
    tokensIn,
    tokensOut,
    tokensCached,
    tokensReasoning,
  }
}

async function callAnthropic(
  channel: LlmChannel,
  input: LlmCallInput,
  fetchImpl: FetchLike,
): Promise<RawCompletion> {
  const userContent = [
    ...(input.images ?? []).map((image) => ({
      type: 'image',
      source: { type: 'base64', media_type: image.mediaType, data: image.base64 },
    })),
    { type: 'text', text: input.user },
  ]
  let res: Response
  try {
    res = await fetchImpl(`${channel.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'x-api-key': channel.apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: channel.model,
        max_tokens: input.maxTokens,
        temperature: input.temperature ?? 0.2,
        system: input.system,
        messages: [{ role: 'user', content: userContent }],
      }),
      signal: AbortSignal.timeout(input.timeoutMs ?? LLM_TIMEOUT_MS),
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
  const payload = JSON.parse(text) as {
    content?: { type: string; text?: string }[]
    stop_reason?: string
    usage?: {
      input_tokens?: number
      output_tokens?: number
      cache_read_input_tokens?: number
      cache_creation_input_tokens?: number
    }
  }
  if (payload.stop_reason === 'max_tokens') {
    // 推理型模型的思考与正文共用 max_tokens 预算：截断是可再试的（换次思考长度往往就过）。
    throw new LlmError(`模型输出因 max_tokens 截断${input.jsonMode === false ? '' : '，JSON 不完整'}`, {
      retryable: true,
      code: 'llm_truncated',
      tokensIn: payload.usage?.input_tokens ?? null,
      tokensOut: payload.usage?.output_tokens ?? null,
      tokensCached: anthropicCached(payload.usage),
    })
  }
  const content = (payload.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('')
  if (content.length === 0) {
    throw new LlmError('模型返回空内容', { retryable: true, code: 'llm_bad_json' })
  }
  return {
    text: content,
    tokensIn: payload.usage?.input_tokens ?? null,
    tokensOut: payload.usage?.output_tokens ?? null,
    tokensCached: anthropicCached(payload.usage),
    tokensReasoning: null,
  }
}

function clipSummary(summary: string): string {
  const clipped = summary.slice(0, SUMMARY_MAX_BYTES)
  return clipped === summary ? clipped : `${clipped}…`
}

/**
 * 记账归属 → 课程归属的解析（与迁移 029 的历史回填同一口径）：
 * course 直取；agent_thread / production_section / media_asset / figure 经关联表。
 * 解析不出（未登记的 ref_type、引用已删）返回 null——运行统计按「无课程归属」处理。
 */
export async function resolveRunCourseId(refType: string, refId: string): Promise<string | null> {
  const lookup: Record<string, string> = {
    course: `SELECT id AS course_id FROM courses WHERE id = $1`,
    agent_thread: `SELECT course_id FROM agent_threads WHERE id = $1`,
    production_section: `SELECT course_id FROM sections WHERE id = $1`,
    media_asset: `SELECT course_id FROM media_assets WHERE id = $1`,
    figure: `SELECT course_id FROM figures WHERE id = $1`,
  }
  const sql = lookup[refType]
  if (!sql) return null
  const row = await queryOne<{ course_id: string | null }>(sql, [refId]).catch(() => null)
  return row?.course_id ?? null
}

export async function startRun(input: {
  task: string
  refType: string
  refId: string
  channel: LlmChannel
  runId: string
  /** 操作者账号（actor_id 列）；系统任务可省略。 */
  actorId?: string
}): Promise<void> {
  const courseId = await resolveRunCourseId(input.refType, input.refId)
  await query(
    `INSERT INTO ai_runs (id, source, task_key, ref_type, ref_id, model_id, model, provider, status, course_id, actor_id)
     VALUES ($1, 'producer', $2, $3, $4, $5, $6, $7, 'running', $8, $9)`,
    [
      input.runId,
      input.task,
      input.refType,
      input.refId,
      input.channel.modelId,
      input.channel.model,
      input.channel.provider,
      courseId,
      input.actorId ?? null,
    ],
  )
}

export async function finishRun(input: {
  runId: string
  tokensIn: number | null
  tokensOut: number | null
  tokensCached?: number | null
  tokensReasoning?: number | null
  latencyMs: number
  summary: string
}): Promise<void> {
  await query(
    `UPDATE ai_runs
     SET status = 'succeeded', tokens_in = $2, tokens_out = $3,
         tokens_cached = $6, tokens_reasoning = $7,
         latency_ms = $4, summary = $5, finished_at = now()
     WHERE id = $1`,
    [
      input.runId,
      input.tokensIn,
      input.tokensOut,
      input.latencyMs,
      clipSummary(input.summary),
      input.tokensCached ?? null,
      input.tokensReasoning ?? null,
    ],
  )
  if (input.tokensIn !== null || input.tokensOut !== null) {
    await query(
      `INSERT INTO ai_usage_events (id, run_id, kind, tokens_in, tokens_out)
       VALUES ($1, $2, 'tokens', $3, $4)`,
      [newId('aiUsage'), input.runId, input.tokensIn, input.tokensOut],
    )
  }
}

export async function failRun(input: {
  runId: string
  code: string
  message: string
  tokensIn?: number | null
  tokensOut?: number | null
  tokensCached?: number | null
  tokensReasoning?: number | null
  /** 失败也要记时延：超时的排查靠它（历史上失败行没有时延，只能靠墙钟猜）。 */
  latencyMs?: number | null
}): Promise<void> {
  await query(
    `UPDATE ai_runs
     SET status = 'failed', tokens_in = $3, tokens_out = $4,
         tokens_cached = $6, tokens_reasoning = $7,
         latency_ms = $5, summary = $2, finished_at = now()
     WHERE id = $1`,
    [
      input.runId,
      clipSummary(`${input.code}: ${input.message}`),
      input.tokensIn ?? null,
      input.tokensOut ?? null,
      input.latencyMs ?? null,
      input.tokensCached ?? null,
      input.tokensReasoning ?? null,
    ],
  )
  // 上游已回的用量照样入台账：失败调用（尤其会重试的）花了钱不能不算。
  if (input.tokensIn != null || input.tokensOut != null) {
    await query(
      `INSERT INTO ai_usage_events (id, run_id, kind, tokens_in, tokens_out)
       VALUES ($1, $2, 'tokens', $3, $4)`,
      [newId('aiUsage'), input.runId, input.tokensIn ?? null, input.tokensOut ?? null],
    )
  }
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
  call: (fetchImpl: FetchLike) => Promise<RawCompletion>
  transform: (raw: RawCompletion) => T
  summarize: (data: T) => string
  /** 阶段标记（outline / draft / artifact…）：写进 ai_runs.summary 前缀，供工作台按阶段归类调用。 */
  phase?: string | undefined
  fetchImpl?: FetchLike | undefined
}): Promise<{ data: T; runId: string }> {
  const runId = newId('aiRun')
  await startRun({ task: input.task, refType: input.refType, refId: input.refId, channel: input.channel, runId })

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
    phase: input.phase,
    fetchImpl: input.fetchImpl,
    call: (fetchImpl) =>
      channel.protocol === 'anthropic'
        ? callAnthropic(channel, input, fetchImpl)
        : callOpenai(channel, input, fetchImpl),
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
    phase: input.phase,
    fetchImpl: input.fetchImpl,
    call: (fetchImpl) =>
      channel.protocol === 'anthropic'
        ? callAnthropic(channel, callInput, fetchImpl)
        : callOpenai(channel, callInput, fetchImpl),
    transform: (raw) => raw.text,
    summarize: (text) => `${text.length} 字符`,
  })
  return { text: data, runId }
}
