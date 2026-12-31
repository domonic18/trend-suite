import type { StudentAskRequest, StudentAskStreamEvent, StudentGrant } from '@trend-suite/contracts'
import { parseSseFrame } from '../../shared/sse.js'
import { CoachError } from '../errors.js'
import type { CloudSession } from './session.js'
import { discardBody, errorFromRaw, type CloudTransport } from './transport.js'

interface OpenedStream {
  response: Response
  abort: () => void
  dispose: () => void
}

/** 打开 SSE 回答流：超时只覆盖建流（响应头），建流后链接调用方 signal 贯穿整条流。 */
async function openStream(
  transport: CloudTransport,
  input: StudentAskRequest,
  grant: StudentGrant,
  signal: AbortSignal | undefined,
): Promise<OpenedStream> {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, transport.requestTimeoutMs)
  const onAbort = (): void => {
    controller.abort()
  }
  if (signal !== undefined) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  const dispose = (): void => {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
  try {
    const response = await transport.fetchImpl(`${transport.baseUrl}/v1/qa/ask/stream`, {
      method: 'POST',
      headers: {
        accept: 'text/event-stream',
        'content-type': 'application/json',
        authorization: `Bearer ${grant.accessToken}`,
        'x-device-id': grant.deviceId,
      },
      body: JSON.stringify(input),
      signal: controller.signal,
    })
    clearTimeout(timer)
    return { response, abort: () => controller.abort(), dispose }
  } catch {
    dispose()
    controller.abort()
    if (timedOut) throw new CoachError('request_timeout', 504, '云端响应超时，请重试')
    if (signal?.aborted) throw new CoachError('aborted', 499, '请求已取消')
    throw new CoachError('network_error', 503, '无法连接云端服务，请检查网络后重试')
  }
}

/** 问答流：复用会话续期与 401 单次重试，SSE 帧解析仍是 shared 的唯一实现。 */
export async function* streamCloudAsk(
  session: CloudSession,
  transport: CloudTransport,
  input: StudentAskRequest,
  signal?: AbortSignal,
): AsyncGenerator<StudentAskStreamEvent> {
  let grant = await session.freshGrant()
  let opened = await openStream(transport, input, grant, signal)
  if (opened.response.status === 401) {
    await discardBody(opened.response)
    opened.dispose()
    opened.abort()
    // One refresh-and-retry only; a second 401 ends this authorization attempt.
    grant = await session.refresh(grant)
    opened = await openStream(transport, input, grant, signal)
    if (opened.response.status === 401) {
      await discardBody(opened.response)
      opened.dispose()
      opened.abort()
      await session.clearGrant()
      throw new CoachError('auth_expired', 401, '登录已过期，请重新登录')
    }
  }
  const { response } = opened
  if (response.status === 403) {
    const text = await response.text().catch(() => '')
    opened.dispose()
    opened.abort()
    throw await session.forbiddenFromRaw(text)
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    opened.dispose()
    opened.abort()
    throw errorFromRaw({ status: response.status, ok: false, text })
  }
  if (response.body === null) {
    opened.dispose()
    opened.abort()
    throw new CoachError('invalid_response', 502, '云端没有返回流式响应体')
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>
      try {
        chunk = await reader.read()
      } catch {
        if (signal?.aborted) throw new CoachError('aborted', 499, '请求已取消')
        throw new CoachError('network_error', 503, '云端流式响应中断，请重试')
      }
      if (chunk.done) break
      buffer += decoder.decode(chunk.value, { stream: true })
      let boundary = buffer.indexOf('\n\n')
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        for (const event of parseSseFrame(frame)) yield event
        boundary = buffer.indexOf('\n\n')
      }
    }
    buffer += decoder.decode()
    if (buffer.trim() !== '') {
      for (const event of parseSseFrame(buffer)) yield event
    }
  } finally {
    opened.dispose()
    reader.cancel().catch(() => undefined)
    opened.abort()
  }
}
