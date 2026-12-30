import assert from 'node:assert/strict'
import test from 'node:test'
import type { StudentQaContext } from '@trend-suite/contracts'
import { ApiError } from '../src/client/api.js'
import { newChatId, panelAskIdempotencyKey, recentTitle } from '../src/client/chat-keys.js'
import {
  CHAT_RECENT_KEY,
  chatCourseKey,
  loadCourseMessages,
  loadRecent,
  upsertRecent,
  saveCourseMessages,
  saveRecent,
  trimCourseMessages,
  type ChatMessage,
  type ChatStorage,
  type RecentQuestion,
} from '../src/client/chat-storage.js'
import { createSseAccumulator, streamAskEvents } from '../src/client/chat-stream.js'
import {
  abortChatStreams,
  getChatStoreSnapshot,
  loadCourseChat,
  resetChatStore,
  retryAnswer,
  sendQuestion,
  setPrefill,
  stopStreaming,
  subscribeChatStore,
} from '../src/client/chat-store.js'
import { CHAT_MESSAGES_PER_COURSE, CHAT_RECENT_LIMIT } from '../src/shared/model.js'
import { encodeSseEvent } from '../src/shared/sse.js'

const citation = {
  number: 1,
  segmentId: 'seg-damping',
  label: '原片 00:12',
  courseId: 'course-1',
  sectionId: '1-2',
  sectionTitle: '阻尼运动的节奏',
}

const doneResponse = {
  requestId: 'req_1',
  outcome: 'answered' as const,
  answer: '阻尼运动是趋势运行中动能逐步衰竭的比喻。',
  citations: [citation],
  nearest: [],
  usage: { charged: 1, balance: 12, unit: '次' as const },
}

const askContext: StudentQaContext = {
  courseId: 'course-1',
  courseTitle: '趋势分析入门',
  sectionId: '1-2',
  sectionTitle: '阻尼运动的节奏',
}

const askInput = {
  question: '阻尼运动是什么？',
  idempotencyKey: 'coach-ask:panel:q-1',
  context: askContext,
}

function memoryStorage(limit = Number.POSITIVE_INFINITY): ChatStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > limit) throw new Error('quota exceeded')
      data.set(key, value)
    },
  }
}

function createLocalStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => {
      map.clear()
    },
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => {
      map.delete(key)
    },
    setItem: (key, value) => {
      map.set(key, String(value))
    },
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitFor 超时')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

interface SseFetchOptions {
  status?: number
  errorBody?: unknown
  holdOpen?: boolean
  gateAfter?: number
}

interface SseFetch {
  fetchImpl: typeof fetch
  release: () => void
  request: () => { url: string; body: unknown; signal: AbortSignal | undefined } | undefined
  aborted: () => boolean
}

function sseFetch(events: unknown[], options: SseFetchOptions = {}): SseFetch {
  let recorded: { url: string; body: unknown; signal: AbortSignal | undefined } | undefined
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let abortObserved = false
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const signal = init?.signal ?? undefined
    recorded = {
      url: String(input),
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
      signal,
    }
    if (options.status !== undefined && options.status >= 400) {
      return new Response(JSON.stringify(options.errorBody ?? {}), {
        status: options.status,
        headers: { 'content-type': 'application/json' },
      })
    }
    const encoder = new TextEncoder()
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({
      start(streamController) {
        controller = streamController
      },
    })
    if (signal !== undefined) {
      const onAbort = (): void => {
        abortObserved = true
        try {
          controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        } catch {
          /* 流已关闭 */
        }
      }
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }
    void (async () => {
      const gateAfter = options.gateAfter ?? -1
      for (let index = 0; index < events.length; index += 1) {
        if (index === gateAfter) await gate
        if (signal?.aborted === true) return
        controller.enqueue(encoder.encode(encodeSseEvent(events[index] as never)))
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      if (options.holdOpen === true) {
        await gate
        if (signal?.aborted === true) return
      }
      try {
        controller.close()
      } catch {
        /* 已中止 */
      }
    })()
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }) as typeof fetch
  return { fetchImpl, release: () => release(), request: () => recorded, aborted: () => abortObserved }
}

function withGlobalFetch<T>(fetchImpl: typeof fetch, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch
  globalThis.fetch = fetchImpl
  return run().finally(() => {
    globalThis.fetch = original
  })
}

function useLocalStorage(): void {
  ;(globalThis as { localStorage?: Storage }).localStorage = createLocalStorage()
  resetChatStore()
}

test('chat-keys: 幂等键前缀、标题截断、ID 唯一', () => {
  assert.equal(panelAskIdempotencyKey('q-1'), 'coach-ask:panel:q-1')
  assert.ok(panelAskIdempotencyKey(newChatId()).length >= 8)
  assert.ok(panelAskIdempotencyKey(newChatId()).length <= 128)

  assert.equal(recentTitle('  阻尼  运动\n是什么  '), '阻尼 运动 是什么')
  const long = '一'.repeat(30)
  assert.equal(recentTitle(long), `${'一'.repeat(24)}…`)

  const ids = new Set(Array.from({ length: 20 }, () => newChatId()))
  assert.equal(ids.size, 20)
})

test('chat-storage: 读写往返、异常中断修正为 stopped、超限裁剪保留最近', () => {
  const storage = memoryStorage()
  const messages: ChatMessage[] = [
    { id: 'm-1', role: 'user', text: '问题一', questionId: 'q-1', status: 'done', createdAt: 1 },
    {
      id: 'm-2',
      role: 'assistant',
      text: '回答一',
      questionId: 'q-1',
      status: 'done',
      outcome: 'answered',
      citations: [citation],
      usage: { charged: 1, balance: 12, unit: '次' },
      context: askContext,
      createdAt: 2,
    },
    { id: 'm-3', role: 'assistant', text: '只流了一半', questionId: 'q-2', status: 'streaming', createdAt: 3 },
  ]
  saveCourseMessages('course-1', messages, storage)
  const loaded = loadCourseMessages('course-1', storage)
  assert.equal(loaded.length, 3)
  assert.deepEqual(loaded[1]?.citations, [citation])
  assert.deepEqual(loaded[1]?.context, askContext)
  assert.equal(loaded[2]?.status, 'stopped', '读出时 streaming 修正为 stopped')

  storage.setItem(chatCourseKey('course-1'), '{not-json')
  assert.deepEqual(loadCourseMessages('course-1', storage), [])

  const many: ChatMessage[] = Array.from({ length: CHAT_MESSAGES_PER_COURSE + 10 }, (_value, index) => ({
    id: `m-${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `消息 ${index}`,
    status: 'done',
    createdAt: index,
  }))
  assert.equal(trimCourseMessages(many).length, CHAT_MESSAGES_PER_COURSE)
  assert.equal(trimCourseMessages(many)[0]?.id, 'm-10')
  saveCourseMessages('course-1', many, storage)
  const trimmed = loadCourseMessages('course-1', storage)
  assert.equal(trimmed.length, CHAT_MESSAGES_PER_COURSE)
  assert.equal(trimmed.at(-1)?.id, `m-${CHAT_MESSAGES_PER_COURSE + 9}`)
})

test('chat-storage: 配额溢出降级裁剪不抛，保留最近消息', () => {
  const storage = memoryStorage(900)
  const messages: ChatMessage[] = Array.from({ length: 12 }, (_value, index) => ({
    id: `m-${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: '很长的内容'.repeat(40),
    status: 'done',
    createdAt: index,
  }))
  assert.doesNotThrow(() => saveCourseMessages('course-1', messages, storage))
  const loaded = loadCourseMessages('course-1', storage)
  assert.ok(loaded.length > 0 && loaded.length < 12)
  assert.equal(loaded.at(-1)?.id, 'm-11')

  const hopeless = memoryStorage(10)
  assert.doesNotThrow(() => saveCourseMessages('course-1', messages, hopeless))
  assert.equal(loadCourseMessages('course-1', hopeless).length, 0)
})

test('chat-storage: 最近提问去重置顶、上限 20、坏数据忽略', () => {
  const storage = memoryStorage()
  const make = (index: number): RecentQuestion => ({
    courseId: 'course-1',
    courseTitle: '趋势分析入门',
    questionId: `q-${index}`,
    title: `问题 ${index}`,
    at: index,
  })
  let recent: RecentQuestion[] = []
  for (let index = 0; index < CHAT_RECENT_LIMIT + 5; index += 1) {
    recent = upsertRecent(recent, make(index))
  }
  assert.equal(recent.length, CHAT_RECENT_LIMIT)
  assert.equal(recent[0]?.questionId, `q-${CHAT_RECENT_LIMIT + 4}`)

  const bumped = upsertRecent(recent, make(10))
  assert.equal(bumped.length, CHAT_RECENT_LIMIT)
  assert.equal(bumped[0]?.questionId, 'q-10')
  assert.equal(bumped.filter((item) => item.questionId === 'q-10').length, 1)

  saveRecent(bumped, storage)
  assert.equal(loadRecent(storage).length, CHAT_RECENT_LIMIT)

  storage.setItem(CHAT_RECENT_KEY, JSON.stringify([{ courseId: 'course-1' }, make(1)]))
  assert.equal(loadRecent(storage).length, 1)
  assert.equal(loadRecent(storage)[0]?.questionId, 'q-1')

  storage.setItem(CHAT_RECENT_KEY, '[]')
  assert.deepEqual(loadRecent(storage), [])
})

test('chat-stream: accumulator 拼接跨 chunk 半行与 CRLF', () => {
  const events = [
    { type: 'citations', requestId: 'req_1', citations: [citation] },
    { type: 'delta', text: '阻尼' },
    { type: 'done', response: doneResponse },
  ]
  const wire = events.map((event) => encodeSseEvent(event as never)).join('').replace(/\n/g, '\r\n')
  const accumulator = createSseAccumulator()
  const collected: unknown[] = []
  for (let index = 0; index < wire.length; index += 7) {
    collected.push(...accumulator.push(wire.slice(index, index + 7)))
  }
  assert.deepEqual(collected, events)

  const noisy = createSseAccumulator()
  assert.deepEqual(noisy.push(': keep-alive\n\ndata: {bad json}\n\n'), [])
  assert.deepEqual(noisy.push(`data: ${JSON.stringify(events[1])}\n\n`), [events[1]])
})

test('chat-stream: 正常流收集事件并带请求体；非 2xx / 无 done / 网络错 / 中止映射 ApiError', async () => {
  const events = [
    { type: 'citations', requestId: 'req_1', citations: [citation] },
    { type: 'delta', text: '阻尼' },
    { type: 'delta', text: '运动' },
    { type: 'done', response: doneResponse },
  ]
  const realFetch = globalThis.fetch
  const ok = sseFetch(events)
  const received: unknown[] = []
  await streamAskEvents(askInput, {
    fetchImpl: ok.fetchImpl,
    onEvent: (event) => received.push(event),
  })
  assert.deepEqual(received, events)
  assert.equal(ok.request()?.url, '/trend-coach/api/ask/stream')
  assert.deepEqual(ok.request()?.body, askInput)

  const quota = sseFetch([], {
    status: 409,
    errorBody: { error: { code: 'quota_exhausted', message: '额度不足' } },
  })
  await assert.rejects(
    () => streamAskEvents(askInput, { fetchImpl: quota.fetchImpl, onEvent: () => undefined }),
    (error: unknown) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.code, 'quota_exhausted')
      assert.equal(error.status, 409)
      assert.equal(error.message, '额度不足')
      return true
    },
  )

  const cut = sseFetch([{ type: 'citations', requestId: 'req_1', citations: [citation] }])
  await assert.rejects(
    () => streamAskEvents(askInput, { fetchImpl: cut.fetchImpl, onEvent: () => undefined }),
    (error: unknown) => error instanceof ApiError && error.code === 'invalid_response',
  )

  await assert.rejects(
    () =>
      streamAskEvents(askInput, {
        fetchImpl: (async () => {
          throw new TypeError('fetch failed')
        }) as typeof fetch,
        onEvent: () => undefined,
      }),
    (error: unknown) => error instanceof ApiError && error.code === 'network_error',
  )

  const controller = new AbortController()
  const hanging = sseFetch(events, { holdOpen: true, gateAfter: 1 })
  const pending = streamAskEvents(askInput, {
    signal: controller.signal,
    fetchImpl: hanging.fetchImpl,
    onEvent: () => undefined,
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  controller.abort()
  await assert.rejects(pending, (error: unknown) => error instanceof ApiError && error.code === 'aborted')
  assert.equal(hanging.aborted(), true)
  assert.equal(globalThis.fetch, realFetch)
})

test('chat-store: 流式累加 → done 落引用/额度/最近提问，请求带幂等键与上下文', async () => {
  useLocalStorage()
  const events = [
    { type: 'citations', requestId: 'req_1', citations: [citation] },
    { type: 'delta', text: '阻尼' },
    { type: 'delta', text: '运动' },
    { type: 'done', response: doneResponse },
  ]
  const mock = sseFetch(events, { gateAfter: 2 })
  await withGlobalFetch(mock.fetchImpl, async () => {
    const questionId = sendQuestion('course-1', ' 阻尼运动是什么？ ', {
      context: askContext,
      courseTitle: '趋势分析入门',
    })
    assert.ok(questionId !== null)

    await waitFor(() => {
      const assistant = getChatStoreSnapshot().byCourse['course-1']?.at(-1)
      return assistant?.text === '阻尼'
    })
    const mid = getChatStoreSnapshot().byCourse['course-1']?.at(-1)
    assert.equal(mid?.status, 'streaming')
    assert.deepEqual(mid?.citations, [citation])
    assert.equal(getChatStoreSnapshot().recent.length, 0, '未 done 前不进最近提问')

    mock.release()
    await waitFor(() => getChatStoreSnapshot().byCourse['course-1']?.at(-1)?.status === 'done')

    const messages = getChatStoreSnapshot().byCourse['course-1'] ?? []
    assert.equal(messages.length, 2)
    assert.equal(messages[0]?.role, 'user')
    assert.equal(messages[0]?.text, '阻尼运动是什么？')
    const assistant = messages[1]
    assert.equal(assistant?.text, '阻尼运动')
    assert.equal(assistant?.outcome, 'answered')
    assert.deepEqual(assistant?.citations, [citation])
    assert.deepEqual(assistant?.usage, { charged: 1, balance: 12, unit: '次' })

    const request = mock.request()
    assert.equal(request?.url, '/trend-coach/api/ask/stream')
    assert.deepEqual(request?.body, {
      question: '阻尼运动是什么？',
      idempotencyKey: panelAskIdempotencyKey(questionId),
      context: askContext,
    })

    const recent = getChatStoreSnapshot().recent
    assert.equal(recent.length, 1)
    assert.equal(recent[0]?.questionId, questionId)
    assert.equal(recent[0]?.courseTitle, '趋势分析入门')
    assert.equal(recent[0]?.title, '阻尼运动是什么？')

    const stored = loadCourseMessages('course-1')
    assert.equal(stored.length, 2)
    assert.equal(stored[1]?.status, 'done')
    assert.equal(loadRecent().length, 1)
  })
  resetChatStore()
})

test('chat-store: 进行中再发被拒；停止保留已流式文本并落盘 stopped', async () => {
  useLocalStorage()
  const events = [
    { type: 'citations', requestId: 'req_1', citations: [citation] },
    { type: 'delta', text: '已经说了一半' },
  ]
  const mock = sseFetch(events, { holdOpen: true, gateAfter: 2 })
  await withGlobalFetch(mock.fetchImpl, async () => {
    const questionId = sendQuestion('course-1', '阻尼运动是什么？', { context: askContext })
    assert.ok(questionId !== null)
    await waitFor(() => getChatStoreSnapshot().byCourse['course-1']?.at(-1)?.text === '已经说了一半')

    assert.equal(sendQuestion('course-1', '第二个问题'), null, '进行中不允许并发发送')

    stopStreaming('course-1')
    const stopped = getChatStoreSnapshot().byCourse['course-1']?.at(-1)
    assert.equal(stopped?.status, 'stopped')
    assert.equal(stopped?.text, '已经说了一半')
    assert.equal(mock.aborted(), true)
    const stored = loadCourseMessages('course-1')
    assert.equal(stored.at(-1)?.status, 'stopped')

    let again: string | null = null
    await waitFor(() => {
      again = sendQuestion('course-1', '重新问')
      return again !== null
    })
    assert.ok(again !== null, '收尾后可再次提问')
  })
  resetChatStore()
})

test('chat-store: 失败标 failed + errorCode；重试复用同一幂等键与原上下文', async () => {
  useLocalStorage()
  let attempt = 0
  const ok = sseFetch([
    { type: 'citations', requestId: 'req_1', citations: [citation] },
    { type: 'delta', text: '重试后的回答' },
    { type: 'done', response: doneResponse },
  ])
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    attempt += 1
    if (attempt === 1) {
      return new Response(JSON.stringify({ error: { code: 'quota_exhausted', message: '额度不足，请充值后继续' } }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      })
    }
    return ok.fetchImpl(input, init)
  }) as typeof fetch

  await withGlobalFetch(fetchImpl, async () => {
    const questionId = sendQuestion('course-1', '阻尼运动是什么？', {
      context: askContext,
      courseTitle: '趋势分析入门',
    })
    assert.ok(questionId !== null)
    await waitFor(() => getChatStoreSnapshot().byCourse['course-1']?.at(-1)?.status === 'failed')
    const failed = getChatStoreSnapshot().byCourse['course-1']?.at(-1)
    assert.equal(failed?.errorCode, 'quota_exhausted')
    assert.equal(failed?.errorMessage, '额度不足，请充值后继续')
    assert.equal(loadCourseMessages('course-1').at(-1)?.status, 'failed')

    assert.equal(
      retryAnswer('course-1', questionId, { courseTitle: '趋势分析入门' }),
      questionId,
    )
    await waitFor(() => getChatStoreSnapshot().byCourse['course-1']?.at(-1)?.status === 'done')

    assert.equal(attempt, 2)
    assert.deepEqual(ok.request()?.body, {
      question: '阻尼运动是什么？',
      idempotencyKey: panelAskIdempotencyKey(questionId),
      context: askContext,
    })
    const messages = getChatStoreSnapshot().byCourse['course-1'] ?? []
    assert.equal(messages.length, 2, '重试不追加新消息')
    assert.equal(messages[1]?.text, '重试后的回答')
    assert.equal(messages[1]?.errorCode, undefined)
  })
  resetChatStore()
})

test('chat-store: 流内 error 事件收口为 failed；abortChatStreams 中止全部进行中流', async () => {
  useLocalStorage()
  const errorStream = sseFetch([
    { type: 'citations', requestId: 'req_1', citations: [citation] },
    { type: 'error', code: 'upstream_timeout', message: '模型响应超时' },
  ])
  await withGlobalFetch(errorStream.fetchImpl, async () => {
    sendQuestion('course-1', '会超时的问题')
    await waitFor(() => getChatStoreSnapshot().byCourse['course-1']?.at(-1)?.status === 'failed')
    const failed = getChatStoreSnapshot().byCourse['course-1']?.at(-1)
    assert.equal(failed?.errorCode, 'upstream_timeout')
    assert.equal(getChatStoreSnapshot().recent.length, 0)
  })

  const hanging = sseFetch([{ type: 'delta', text: '流式内容' }], { holdOpen: true, gateAfter: 1 })
  await withGlobalFetch(hanging.fetchImpl, async () => {
    // 上一条流的 controller 在 finally 里才释放（CI 负载下晚于 failed 可见）：发问前轮询到真正发出去。
    let questionId: string | null = null
    await waitFor(() => {
      questionId = sendQuestion('course-1', '切课时还在流的问题')
      return questionId !== null
    })
    assert.ok(questionId !== null)
    await waitFor(() => getChatStoreSnapshot().byCourse['course-1']?.at(-1)?.text === '流式内容')
    abortChatStreams()
    const stopped = getChatStoreSnapshot().byCourse['course-1']?.at(-1)
    assert.equal(stopped?.status, 'stopped')
    assert.equal(stopped?.text, '流式内容')
    assert.equal(hanging.aborted(), true)
    assert.equal(loadCourseMessages('course-1').at(-1)?.status, 'stopped')
  })
  resetChatStore()
})

test('chat-store: 懒加载本机对话与 prefill 消费、订阅通知', () => {
  useLocalStorage()
  saveCourseMessages('course-1', [
    { id: 'm-1', role: 'user', text: '旧问题', questionId: 'q-0', status: 'done', createdAt: 1 },
    { id: 'm-2', role: 'assistant', text: '旧回答', questionId: 'q-0', status: 'streaming', createdAt: 2 },
  ])
  let notifications = 0
  const unsubscribe = subscribeChatStore(() => {
    notifications += 1
  })
  const loaded = loadCourseChat('course-1')
  assert.equal(loaded.length, 2)
  assert.equal(loaded[1]?.status, 'stopped', '重启后回读把中断流标 stopped')
  assert.equal(loadCourseChat('course-1'), loaded, '缓存命中不重复加载')
  assert.ok(notifications >= 1)

  setPrefill('这段内容：\n“引用原文”\n')
  const snapshot = getChatStoreSnapshot()
  assert.equal(snapshot.prefill?.text, '这段内容：\n“引用原文”\n')
  assert.equal(snapshot.focusQuestion, 1)
  unsubscribe()
  resetChatStore()
  assert.equal(getChatStoreSnapshot().prefill, null)
  assert.deepEqual(getChatStoreSnapshot().byCourse, {})
})
