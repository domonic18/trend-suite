import type { StudentAskRequest, StudentAskStreamEvent } from '@trend-suite/contracts'
import { parseSseFrame } from '../../../shared/sse.js'
import { API_BASE, ApiError } from '../../lib/api.js'

export interface SseAccumulator {
  /** 喂入一段文本，产出已完整（空行收尾）的 SSE 帧里携带的事件。 */
  push(chunk: string): StudentAskStreamEvent[]
}

/** 跨 chunk 拼接 SSE：处理半行、`\r\n` 与一帧多行，交给共享的 parseSseFrame 解析。 */
export function createSseAccumulator(): SseAccumulator {
  let buffer = ''
  return {
    push(chunk: string): StudentAskStreamEvent[] {
      buffer += chunk
      const events: StudentAskStreamEvent[] = []
      for (;;) {
        const match = /\r?\n\r?\n/.exec(buffer)
        if (match === null) break
        const frame = buffer.slice(0, match.index)
        buffer = buffer.slice(match.index + match[0].length)
        if (frame.trim() === '') continue
        events.push(...parseSseFrame(frame))
      }
      return events
    },
  }
}

export interface StreamAskOptions {
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  onEvent: (event: StudentAskStreamEvent) => void
}

/**
 * 面板内问答流：`POST /trend-coach/api/ask/stream`。
 * 非 2xx 读云端错误体抛 ApiError（如 409 quota_exhausted）；流未以 done/error 收口抛
 * `invalid_response`；主动停止抛 `aborted`；网络失败抛 `network_error`。
 */
export async function streamAskEvents(
  input: StudentAskRequest,
  options: StreamAskOptions,
): Promise<void> {
  const { signal, onEvent } = options
  const fetchImpl = options.fetchImpl ?? fetch
  let response: Response
  try {
    response = await fetchImpl(`${API_BASE}/ask/stream`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { accept: 'text/event-stream', 'content-type': 'application/json' },
      body: JSON.stringify(input),
      ...(signal === undefined ? {} : { signal }),
    })
  } catch (error) {
    if (signal?.aborted === true || (error instanceof Error && error.name === 'AbortError')) {
      throw new ApiError('aborted', 0, '')
    }
    throw new ApiError('network_error', 0, '')
  }

  if (!response.ok) {
    let code = 'http_error'
    let message = ''
    try {
      const data = (await response.json()) as unknown
      if (isObject(data) && isObject(data.error)) {
        if (typeof data.error.code === 'string' && data.error.code.trim() !== '') {
          code = data.error.code
        }
        if (typeof data.error.message === 'string') message = data.error.message
      }
    } catch {
      /* 非 JSON 错误体：按 http_error 处理 */
    }
    throw new ApiError(code, response.status, message)
  }

  if (response.body === null) {
    throw new ApiError('invalid_response', response.status, '')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const accumulator = createSseAccumulator()
  let terminal = false
  const emit = (events: StudentAskStreamEvent[]): void => {
    for (const event of events) {
      if (terminal) continue
      onEvent(event)
      if (event.type === 'done' || event.type === 'error') terminal = true
    }
  }

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (signal?.aborted === true) throw new ApiError('aborted', 0, '')
      emit(accumulator.push(decoder.decode(value, { stream: true })))
    }
    const tail = decoder.decode()
    if (tail !== '') emit(accumulator.push(tail))
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (signal?.aborted === true || (error instanceof Error && error.name === 'AbortError')) {
      throw new ApiError('aborted', 0, '')
    }
    throw new ApiError('network_error', 0, '')
  } finally {
    if (signal?.aborted === true) void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }

  if (signal?.aborted === true) throw new ApiError('aborted', 0, '')
  if (!terminal) throw new ApiError('invalid_response', response.status, '')
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
