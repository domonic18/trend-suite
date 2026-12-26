import { randomUUID } from 'node:crypto'
import type { StudentAskResponse, StudentQaContext } from '@trend-suite/contracts'
import {
  COACH_CITATIONS_FENCE,
  COACH_MODEL_ID,
  COACH_NEAREST_FENCE,
  COACH_PROVIDER_ID,
  COACH_USAGE_FENCE,
} from '../shared/model.js'
import type { CloudClient } from './cloud.js'
import { CoachError } from './errors.js'
import type { StudyStore } from './study.js'

/**
 * 抛给 DSH 的适配层失败。宿主 normalizeLlmFailure 只读 Error 的 own 数据属性
 * `code` 与 `failure`（且二者 code 一致）才会保留 provider-neutral 失败码。
 */
export class CoachAdapterError extends Error {
  readonly code: string
  readonly failure: Readonly<{ message: string; code: string }>

  constructor(code: string, message: string) {
    const text = message.trim() === '' ? '趋势伴学请求失败' : message
    super(text)
    this.name = 'CoachAdapterError'
    this.code = code
    this.failure = Object.freeze({ message: text, code })
  }
}

/** 云端错误码 → DSH LlmFailure 码（见 dsh-llm 内置失败码表）。 */
export function dshFailureCode(cloudCode: string): string {
  switch (cloudCode) {
    case 'aborted':
    case 'llm_canceled':
      return 'ABORTED'
    case 'not_signed_in':
      return 'ACCOUNT_SIGN_IN_REQUIRED'
    case 'auth_expired':
    case 'device_mismatch':
    case 'invalid_cloud_base_url':
      return 'AUTH'
    case 'quota_exhausted':
    case 'budget_exhausted':
      return 'QUOTA'
    case 'request_timeout':
      return 'TIMEOUT'
    case 'network_error':
    case 'timeout':
      return 'TRANSPORT'
    case 'model_not_configured':
      return 'INVALID_CONFIG'
    case 'invalid_request':
    case 'payload_too_large':
      return 'INVALID_REQUEST'
    case 'invalid_response':
    case 'llm_truncated':
      return 'INVALID_RESPONSE'
    case 'upstream_error':
      return 'SERVER'
    default:
      return cloudCode.startsWith('upstream') ? 'SERVER' : 'UNKNOWN'
  }
}

interface AdapterMessageLike {
  role?: unknown
  id?: unknown
  content?: unknown
  source?: { kind?: unknown } | null
}

export interface LastUserInput {
  text: string
  messageId?: string
}

function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue
    const candidate = block as { type?: unknown; text?: unknown }
    if (candidate.type === 'text' && typeof candidate.text === 'string') parts.push(candidate.text)
  }
  return parts.join('\n').trim()
}

/**
 * 最近一条真人用户消息（跳过重试/系统提示等 source.kind !== 'user' 的用户角色消息）。
 * 文本为空的消息跳过，继续往前找。
 */
export function lastUserInput(messages: unknown): LastUserInput | undefined {
  if (!Array.isArray(messages)) return undefined
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index] as AdapterMessageLike | null | undefined
    if (typeof message !== 'object' || message === null || message.role !== 'user') continue
    const source = message.source
    if (
      typeof source === 'object' &&
      source !== null &&
      source.kind !== undefined &&
      source.kind !== 'user'
    ) {
      continue
    }
    const text = textOfContent(message.content)
    if (text === '') continue
    const id = typeof message.id === 'string' && message.id !== '' ? message.id : undefined
    return id === undefined ? { text } : { text, messageId: id }
  }
  return undefined
}

export function extractLastUserText(messages: unknown): string | undefined {
  return lastUserInput(messages)?.text
}

/**
 * 云端幂等键：同一会话同一条用户消息内的模型重试/多次调用稳定命中同一键，
 * 不重复扣费；新消息得到新键。缺会话或消息 id 时退回一次性随机键。
 */
export function coachAskIdempotencyKey(sessionId: string | undefined, messages: unknown): string {
  const input = lastUserInput(messages)
  if (sessionId !== undefined && input?.messageId !== undefined) {
    return `coach-ask:${sessionId}:${input.messageId}`
  }
  return `coach-ask-once:${randomUUID()}`
}

export function fenceBlock(lang: string, payload: unknown): string {
  return `\`\`\`${lang}\n${JSON.stringify(payload)}\n\`\`\``
}

/**
 * 回答末尾的围栏块：引用芯片 / 未覆盖时最近知识点 / 额度提示。
 * 客户端围栏层按语言标识解析成可点芯片与提示条；正文增量只含模型生成的答案。
 */
export function buildCoachTrailer(response: StudentAskResponse): string {
  const parts: string[] = []
  if (response.outcome === 'not_covered') {
    parts.push('课程未覆盖这个问题。')
    if (response.nearest.length > 0) {
      parts.push(fenceBlock(COACH_NEAREST_FENCE, { topics: response.nearest }))
    }
  } else if (response.citations.length > 0) {
    parts.push(fenceBlock(COACH_CITATIONS_FENCE, { citations: response.citations }))
  }
  parts.push(
    fenceBlock(COACH_USAGE_FENCE, {
      charged: response.usage.charged,
      balance: response.usage.balance,
      unit: response.usage.unit,
    }),
  )
  return `\n\n${parts.join('\n\n')}`
}

type AdapterChunk =
  | { type: 'block-start'; index: number; blockType: 'text' }
  | { type: 'text-delta'; index: number; text: string }
  | { type: 'block-end'; index: number; block: { type: 'text'; text: string } }
  | { type: 'finish'; reason: { kind: 'stop' } }

interface AdapterImageInput {
  width: number
  height: number
  bytes: number
}

interface AdapterStreamOptions {
  provider?: unknown
  model?: unknown
  messages?: unknown
  sessionId?: unknown
  signal?: AbortSignal
}

export interface CoachAdapterOptions {
  cloud: CloudClient
  study: StudyStore
}

const MODEL_NAME = '趋势伴学答疑'
const MODEL_DESCRIPTION = '云端检索已发布趋势课程教材，流式返回带引用的回答（每次消耗 1 次问答额度）。'
const MAX_QUESTION_CHARS = 2000

function modelInfo(provider: string, model: string): {
  provider: string
  id: string
  name: string
  description: string
} {
  return {
    provider,
    id: model,
    name: model === COACH_MODEL_ID ? MODEL_NAME : model,
    description: MODEL_DESCRIPTION,
  }
}

function makeAbortController(signal: AbortSignal | undefined): {
  controller: AbortController
  dispose: () => void
} {
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  if (signal !== undefined) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  return {
    controller,
    dispose: () => signal?.removeEventListener('abort', onAbort),
  }
}

export function createCoachAdapter({ cloud, study }: CoachAdapterOptions) {
  async function* streamCoachAnswer(options: AdapterStreamOptions): AsyncGenerator<AdapterChunk> {
    if (options.provider !== COACH_PROVIDER_ID || options.model !== COACH_MODEL_ID) {
      throw new CoachAdapterError('INVALID_REQUEST', '趋势伴学模型标识不匹配')
    }
    const sessionId =
      typeof options.sessionId === 'string' && options.sessionId !== ''
        ? options.sessionId
        : undefined
    const input = lastUserInput(options.messages)
    if (input === undefined) {
      throw new CoachAdapterError('INVALID_REQUEST', '没有可回答的学员问题')
    }
    if (input.text.length > MAX_QUESTION_CHARS) {
      throw new CoachAdapterError('INVALID_REQUEST', `问题过长（最多 ${MAX_QUESTION_CHARS} 字）`)
    }
    const { controller, dispose } = makeAbortController(options.signal)

    let text = ''
    let started = false
    let response: StudentAskResponse | undefined
    let failureCode: string | undefined

    try {
      if (controller.signal.aborted) {
        failureCode = 'aborted'
        throw new CoachAdapterError('ABORTED', '请求已取消')
      }
      const context: StudentQaContext | undefined = study.getContext(sessionId)
      const events = cloud.streamAsk(
        {
          question: input.text,
          idempotencyKey: coachAskIdempotencyKey(sessionId, options.messages),
          ...(context === undefined ? {} : { context }),
        },
        controller.signal,
      )
      for await (const event of events) {
        if (event.type === 'delta') {
          if (!started) {
            started = true
            yield { type: 'block-start', index: 0, blockType: 'text' }
          }
          text += event.text
          yield { type: 'text-delta', index: 0, text: event.text }
          continue
        }
        if (event.type === 'citations') continue
        if (event.type === 'done') {
          response = event.response
          continue
        }
        failureCode = event.code
        throw new CoachAdapterError(dshFailureCode(event.code), event.message)
      }
      if (response === undefined) {
        failureCode = 'unknown'
        throw new CoachAdapterError('TRANSPORT', '云端问答流提前结束')
      }
      if (controller.signal.aborted) {
        failureCode = 'aborted'
        throw new CoachAdapterError('ABORTED', '请求已取消')
      }

      study.recordQa(sessionId, response)
      const trailer = buildCoachTrailer(response)
      if (!started) {
        started = true
        yield { type: 'block-start', index: 0, blockType: 'text' }
      }
      text += trailer
      yield { type: 'text-delta', index: 0, text: trailer }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } catch (error) {
      if (error instanceof CoachAdapterError) {
        study.recordQaFailure(sessionId, failureCode ?? error.code.toLowerCase())
        throw error
      }
      if (error instanceof CoachError) {
        study.recordQaFailure(sessionId, error.code)
        throw new CoachAdapterError(dshFailureCode(error.code), error.message)
      }
      study.recordQaFailure(sessionId, failureCode ?? 'unknown')
      const message = error instanceof Error && error.message !== '' ? error.message : '趋势伴学请求失败'
      throw new CoachAdapterError('UNKNOWN', message)
    } finally {
      dispose()
      controller.abort()
    }
  }

  return {
    providerInfo: (provider: string): { id: string; name: string } => ({
      id: provider,
      name: '趋势伴学',
    }),
    providerRetryPolicy: (): undefined => undefined,
    imageRequestPricing: (): undefined => undefined,
    imageRequestTarget: (_provider: string, _model: string, image: AdapterImageInput) => ({
      width: image.width,
      height: image.height,
      maxImageBytes: image.bytes,
      imageTargetBytes: image.bytes,
    }),
    listModels: async (provider: string) => [modelInfo(provider, COACH_MODEL_ID)],
    resolveModel: async (provider: string, model: string) => modelInfo(provider, model),
    prepareCall: async (provider: string, model: string, _signal?: AbortSignal) => {
      const resolved = modelInfo(provider, model)
      return {
        model: resolved,
        stream: (options: AdapterStreamOptions) => streamCoachAnswer(options),
      }
    },
  }
}
