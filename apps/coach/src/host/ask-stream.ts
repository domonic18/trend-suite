import type { ServerResponse } from 'node:http'
import { studentAskRequest } from '@trend-suite/contracts'
import type { StudentAskRequest, StudentAskStreamEvent } from '@trend-suite/contracts'
import { encodeSseEvent } from '../shared/sse.js'
import { CoachError } from './errors.js'

/** 只依赖 streamAsk 的形状，便于测试注入桩实现。 */
export interface AskStreamCloud {
  streamAsk: (
    input: StudentAskRequest,
    signal?: AbortSignal,
  ) => AsyncGenerator<StudentAskStreamEvent>
}

export interface PipeAskStreamInput {
  res: ServerResponse
  cloud: AskStreamCloud
  /** 已 JSON 解析的请求体（路由 readJsonBody 产出），在这里按 studentAskRequest 校验。 */
  input: unknown
}

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-store, no-transform',
  'x-accel-buffering': 'no',
  'x-content-type-options': 'nosniff',
}

/**
 * 课程面板内联对话的问答透传：`POST /ask/stream`。
 * 首事件到达前出错抛 CoachError 由路由层写 JSON 错误；提交 SSE 响应头之后，
 * 错误只能以 SSE `error` 事件收口（P18）。客户端断开 → abort → 上游断开不扣费。
 */
export async function pipeAskStream({ res, cloud, input }: PipeAskStreamInput): Promise<void> {
  const parsed = studentAskRequest.safeParse(input)
  if (!parsed.success) {
    throw new CoachError('invalid_request', 400, '请求参数不合法')
  }

  const abort = new AbortController()
  // req 的 close 在请求体读完即触发，不能用来判断开；res 未正常结束就 close 才是客户端断开（P18）。
  const onClose = (): void => {
    if (!res.writableEnded) abort.abort()
  }
  res.once('close', onClose)

  let committed = false
  const writeEvent = (event: StudentAskStreamEvent): void => {
    if (res.writableEnded || res.destroyed) return
    res.write(encodeSseEvent(event))
  }

  try {
    const stream = cloud.streamAsk(parsed.data, abort.signal)
    const first = await stream.next()
    if (first.done) {
      throw new CoachError('invalid_response', 502, '云端没有返回流式回答')
    }
    if (abort.signal.aborted || res.destroyed) {
      void stream.return(undefined).catch(() => undefined)
      return
    }
    res.writeHead(200, SSE_HEADERS)
    if (typeof res.flushHeaders === 'function') res.flushHeaders()
    committed = true

    let terminal: 'done' | 'error' | null = null
    let event: StudentAskStreamEvent | undefined = first.value
    for (;;) {
      if (event !== undefined) {
        writeEvent(event)
        if (event.type === 'done' || event.type === 'error') {
          terminal = event.type
          void stream.return(undefined).catch(() => undefined)
          break
        }
        event = undefined
      }
      const next = await stream.next()
      if (next.done) break
      event = next.value
    }
    if (!res.writableEnded && !res.destroyed) {
      if (terminal === null && !abort.signal.aborted) {
        // 流结束但没收到 done / error：补一条 error，客户端按失败呈现（云端未收 done 不计费）。
        writeEvent({ type: 'error', code: 'invalid_response', message: '云端流式响应中断，请重试' })
      }
      res.end()
    }
  } catch (error) {
    if (!committed) throw error
    if (res.writableEnded || res.destroyed || abort.signal.aborted) return
    const failure =
      error instanceof CoachError
        ? error
        : new CoachError('internal_error', 500, '插件内部错误，请重试')
    writeEvent({ type: 'error', code: failure.code, message: failure.message })
    res.end()
  } finally {
    res.off('close', onClose)
  }
}
