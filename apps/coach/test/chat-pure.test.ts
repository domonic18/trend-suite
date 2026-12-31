import assert from 'node:assert/strict'
import test from 'node:test'
import type { StudentQaContext } from '@trend-suite/contracts'
import { ApiError } from '../src/client/lib/api.js'
import {
  SESSION_TITLE_MAX,
  cleanSessionTitle,
  newChatId,
  panelAskIdempotencyKey,
  sessionTitle,
} from '../src/client/features/chat/chat-keys.js'
import {
  CHAT_MESSAGES_PER_SESSION,
  CHAT_SESSIONS_PER_COURSE,
  chatCourseKey,
  currentMessagesOf,
  emptyCourseChat,
  loadCourseChat as loadStoredChat,
  pruneCourseChat,
  saveCourseChat,
  sweepLegacyChatStorage,
  trimSessionMessages,
  type ChatMessage,
  type ChatSession,
  type ChatStorage,
  type CourseChat,
} from '../src/client/features/chat/chat-storage.js'
import { createSseAccumulator, streamAskEvents } from '../src/client/features/chat/chat-stream.js'
import {
  abortChatStreams,
  currentMessages,
  deleteSession,
  getChatStoreSnapshot,
  loadCourseChat,
  newSession,
  renameSession,
  resetChatStore,
  retryAnswer,
  sendQuestion,
  setPrefill,
  stopStreaming,
  subscribeChatStore,
  switchSession,
} from '../src/client/features/chat/chat-store.js'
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

const V2_KEY = chatCourseKey('course-1')
const V1_KEY = 'trend-coach.chat.v1.course.course-1'
const V1_RECENT_KEY = 'trend-coach.chat.v1.recent'

function memoryStorage(limit = Number.POSITIVE_INFINITY): ChatStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > limit) throw new Error('quota exceeded')
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
    get length() {
      return data.size
    },
    key: (index) => [...data.keys()][index] ?? null,
  }
}

function message(id: string, role: 'user' | 'assistant', text: string, createdAt = 1): ChatMessage {
  return { id, role, text, status: role === 'user' ? 'done' : 'stopped', createdAt }
}

function session(id: string, updatedAt: number, messages: ChatMessage[] = [message(`${id}-q`, 'user', `${id} 的问题`)]): ChatSession {
  return { id, title: `${id} 的问题`, renamed: false, createdAt: updatedAt, updatedAt, messages }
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

/** 发问并等到真正发出去（上一条流的 controller 在 finally 里才释放）。 */
async function ask(courseId: string, question: string, options: { context?: StudentQaContext } = {}): Promise<string> {
  let questionId = ''
  await waitFor(() => {
    questionId = sendQuestion(courseId, question, options) ?? ''
    return questionId !== ''
  })
  return questionId
}

function hasStreaming(courseId: string): boolean {
  return (getChatStoreSnapshot().byCourse[courseId]?.sessions ?? []).some((item) =>
    item.messages.some((entry) => entry.role === 'assistant' && entry.status === 'streaming'),
  )
}

/** 等这门课的所有在途流收尾。 */
async function settle(courseId: string): Promise<void> {
  await waitFor(() => !hasStreaming(courseId))
  await new Promise((resolve) => setTimeout(resolve, 20))
}

function sessionOf(courseId: string, sessionId: string): ChatSession | undefined {
  return getChatStoreSnapshot().byCourse[courseId]?.sessions.find((item) => item.id === sessionId)
}

test('chat-keys: 幂等键前缀、会话标题截断、ID 唯一', () => {
  assert.equal(panelAskIdempotencyKey('q-1'), 'coach-ask:panel:q-1')
  assert.ok(panelAskIdempotencyKey(newChatId()).length >= 8)
  assert.ok(panelAskIdempotencyKey(newChatId()).length <= 128)

  assert.equal(sessionTitle('  阻尼  运动\n是什么  '), '阻尼 运动 是什么')
  assert.equal(sessionTitle(`${'一'.repeat(24)}…`), `${'一'.repeat(24)}…`)
  assert.equal(sessionTitle('一'.repeat(25)), `${'一'.repeat(24)}…`)

  assert.equal(cleanSessionTitle('  我的  笔记 '), '我的 笔记')
  assert.equal(cleanSessionTitle('二'.repeat(60)), '二'.repeat(SESSION_TITLE_MAX))
  assert.equal(SESSION_TITLE_MAX, 40)
  assert.equal(cleanSessionTitle('   '), '')

  const ids = new Set(Array.from({ length: 20 }, () => newChatId()))
  assert.equal(ids.size, 20)
})

test('chat-storage: v2 往返保留会话与当前指针，中断流修正为 stopped，坏数据回空', () => {
  const storage = memoryStorage()
  const chat: CourseChat = {
    currentId: 's-1',
    sessions: [
      {
        id: 's-1',
        title: '阻尼运动是什么？',
        renamed: false,
        createdAt: 1,
        updatedAt: 2,
        messages: [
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
        ],
      },
      {
        id: 's-2',
        title: '我改过的名字',
        renamed: true,
        createdAt: 3,
        updatedAt: 4,
        messages: [
          { id: 'm-3', role: 'user', text: '问题二', questionId: 'q-2', status: 'done', createdAt: 3 },
          { id: 'm-4', role: 'assistant', text: '只流了一半', questionId: 'q-2', status: 'streaming', createdAt: 4 },
        ],
      },
    ],
  }
  saveCourseChat('course-1', chat, storage)
  const loaded = loadStoredChat('course-1', storage)
  assert.equal(loaded.currentId, 's-1')
  assert.equal(loaded.sessions.length, 2)
  assert.equal(loaded.sessions[0]?.title, '阻尼运动是什么？')
  assert.equal(loaded.sessions[0]?.renamed, false)
  assert.deepEqual(loaded.sessions[0]?.messages[1]?.citations, [citation])
  assert.deepEqual(loaded.sessions[0]?.messages[1]?.context, askContext)
  assert.equal(loaded.sessions[1]?.renamed, true)
  assert.equal(loaded.sessions[1]?.messages[1]?.status, 'stopped', '读出时 streaming 修正为 stopped')
  assert.equal(currentMessagesOf(loaded).length, 2)

  storage.setItem(V2_KEY, '{not-json')
  assert.deepEqual(loadStoredChat('course-1', storage), emptyCourseChat())
  // 当前指针指向已不存在的会话：回到最近的一段。
  storage.setItem(V2_KEY, JSON.stringify({ sessions: [session('s-9', 1)], currentId: 'gone' }))
  assert.equal(loadStoredChat('course-1', storage).currentId, 's-9')
  // 显式的 null 表示停在尚未提问的新对话，要原样保留。
  storage.setItem(V2_KEY, JSON.stringify({ sessions: [session('s-9', 1)], currentId: null }))
  assert.equal(loadStoredChat('course-1', storage).currentId, null)
  assert.deepEqual(currentMessagesOf(loadStoredChat('course-1', storage)), [])
})

test('chat-storage: 收敛规则——丢空会话、每段裁到 60 条、超 20 段丢最旧的非当前会话', () => {
  const many: ChatMessage[] = Array.from({ length: CHAT_MESSAGES_PER_SESSION + 10 }, (_value, index) =>
    message(`m-${index}`, index % 2 === 0 ? 'user' : 'assistant', `消息 ${index}`, index),
  )
  assert.equal(trimSessionMessages(many).length, CHAT_MESSAGES_PER_SESSION)
  assert.equal(trimSessionMessages(many)[0]?.id, 'm-10')

  const sessions = Array.from({ length: CHAT_SESSIONS_PER_COURSE + 5 }, (_value, index) => session(`s-${index}`, 100 - index))
  // 当前停在最旧的一段上：它必须留下，让位的是次旧的五段非当前会话。
  const pruned = pruneCourseChat({ sessions, currentId: 's-24' })
  assert.equal(pruned.sessions.length, CHAT_SESSIONS_PER_COURSE)
  assert.ok(pruned.sessions.some((item) => item.id === 's-24'))
  assert.ok(!pruned.sessions.some((item) => item.id === 's-19'))
  assert.ok(pruned.sessions.some((item) => item.id === 's-18'))

  const trimmed = pruneCourseChat({ sessions: [{ ...session('s-x', 1), messages: many }], currentId: 's-x' })
  assert.equal(trimmed.sessions[0]?.messages.length, CHAT_MESSAGES_PER_SESSION)

  const empties = pruneCourseChat({
    currentId: 's-cur',
    sessions: [
      session('s-cur', 3, []),
      session('s-empty', 2, []),
      session('s-live', 1),
    ],
  })
  assert.deepEqual(empties.sessions.map((item) => item.id), ['s-cur', 's-live'])

  // 无需收敛时原样返回；saveCourseChat 返回真正落盘的那份（已收敛），调用方据此同步内存。
  const clean: CourseChat = { sessions: [session('s-1', 1)], currentId: 's-1' }
  assert.equal(pruneCourseChat(clean), clean)
  const storage = memoryStorage()
  assert.equal(saveCourseChat('course-1', clean, storage), clean)
  const saved = saveCourseChat('course-1', { sessions, currentId: 's-24' }, storage)
  assert.equal(saved.sessions.length, CHAT_SESSIONS_PER_COURSE)
  assert.equal(loadStoredChat('course-1', storage).sessions.length, CHAT_SESSIONS_PER_COURSE)
})

test('chat-storage: v1 平铺记录迁成一段会话（标题取首问、旧键删除），最近提问一并清掉', () => {
  useLocalStorage()
  localStorage.setItem(
    V1_KEY,
    JSON.stringify([
      { id: 'm-1', role: 'user', text: '旧问题', questionId: 'q-0', status: 'done', createdAt: 100 },
      { id: 'm-2', role: 'assistant', text: '旧回答', questionId: 'q-0', status: 'streaming', createdAt: 200 },
    ]),
  )
  localStorage.setItem('trend-coach.chat.v1.course.course-9', JSON.stringify([{ id: 'm-9', role: 'user', text: `${'长'.repeat(30)}`, status: 'done', createdAt: 5 }]))
  localStorage.setItem(V1_RECENT_KEY, JSON.stringify([{ courseId: 'course-1', title: '旧问题', questionId: 'q-0', at: 1 }]))
  resetChatStore()

  assert.equal(localStorage.getItem(V1_RECENT_KEY), null, '已无读者的最近提问被清掉')
  assert.equal(localStorage.getItem(V1_KEY), null, '迁移后旧键删除')
  const chat = loadCourseChat('course-1')
  assert.equal(chat.sessions.length, 1)
  assert.equal(chat.sessions[0]?.title, '旧问题')
  assert.equal(chat.sessions[0]?.renamed, false)
  assert.equal(chat.sessions[0]?.createdAt, 100)
  assert.equal(chat.sessions[0]?.updatedAt, 200)
  assert.equal(chat.sessions[0]?.messages[1]?.status, 'stopped', '重启后回读把中断流标 stopped')
  assert.equal(chat.currentId, chat.sessions[0]?.id)
  const stored = JSON.parse(localStorage.getItem(V2_KEY) ?? '{}') as CourseChat
  assert.equal(stored.sessions.length, 1)

  assert.equal(loadCourseChat('course-9').sessions[0]?.title, `${'长'.repeat(24)}…`)

  // 坏掉的 v1 记录：清掉旧键、回空对话。
  localStorage.setItem('trend-coach.chat.v1.course.course-2', '{bad json')
  resetChatStore()
  assert.equal(localStorage.getItem('trend-coach.chat.v1.course.course-2'), null)
  assert.deepEqual(loadCourseChat('course-2'), emptyCourseChat())

  // 没有 removeItem / key 的内存实现：清扫不抛，读到旧记录时仍就地迁移。
  const memory = memoryStorage()
  memory.setItem('trend-coach.chat.v1.course.course-3', JSON.stringify([{ id: 'm-3', role: 'user', text: '内存里的旧问题', status: 'done', createdAt: 1 }]))
  assert.doesNotThrow(() => sweepLegacyChatStorage(memory))
  assert.equal(loadStoredChat('course-3', memory).sessions[0]?.title, '内存里的旧问题')
})

test('chat-storage: 配额溢出逐级让出更早历史，不抛', () => {
  const long = (id: string): ChatMessage => ({ ...message(id, 'user', '很长的内容'.repeat(40)), status: 'done' })
  const storage = memoryStorage(1400)
  const chat: CourseChat = {
    currentId: 's-cur',
    sessions: [
      { ...session('s-cur', 2), messages: Array.from({ length: 6 }, (_value, index) => long(`cur-${index}`)) },
      { ...session('s-old', 1), messages: Array.from({ length: 6 }, (_value, index) => long(`old-${index}`)) },
    ],
  }
  assert.doesNotThrow(() => saveCourseChat('course-1', chat, storage))
  const loaded = loadStoredChat('course-1', storage)
  assert.ok(loaded.sessions.length > 0 && loaded.sessions.length < 2, '先丢最旧的非当前会话')
  assert.equal(loaded.sessions[0]?.id, 's-cur')
  assert.ok(loaded.sessions[0]!.messages.length < 6, '再把各段消息减半')
  assert.equal(loaded.sessions[0]?.messages.at(-1)?.id, 'cur-5', '保留最近的消息')

  const hopeless = memoryStorage(10)
  assert.doesNotThrow(() => saveCourseChat('course-1', chat, hopeless))
  assert.deepEqual(loadStoredChat('course-1', hopeless), emptyCourseChat())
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

test('chat-store: 首问定题并新建会话；流式累加到 done；请求带幂等键与上下文；按 v2 落盘', async () => {
  useLocalStorage()
  const events = [
    { type: 'citations', requestId: 'req_1', citations: [citation] },
    { type: 'delta', text: '阻尼' },
    { type: 'delta', text: '运动' },
    { type: 'done', response: doneResponse },
  ]
  const mock = sseFetch(events, { gateAfter: 2 })
  await withGlobalFetch(mock.fetchImpl, async () => {
    const questionId = await ask('course-1', ' 阻尼运动是什么？ ', { context: askContext })
    await waitFor(() => currentMessages('course-1').at(-1)?.text === '阻尼')
    const chat = getChatStoreSnapshot().byCourse['course-1']
    assert.equal(chat?.sessions.length, 1, '首问新建一段会话')
    assert.equal(chat?.sessions[0]?.title, '阻尼运动是什么？', '标题取首问')
    assert.equal(chat?.sessions[0]?.renamed, false)
    assert.equal(chat?.currentId, chat?.sessions[0]?.id)

    mock.release()
    await waitFor(() => currentMessages('course-1').at(-1)?.status === 'done')

    const messages = currentMessages('course-1')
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

    const done = getChatStoreSnapshot().byCourse['course-1']?.sessions[0]
    assert.ok((done?.updatedAt ?? 0) >= (done?.createdAt ?? Number.MAX_SAFE_INTEGER), '回答完成刷新会话更新时间')

    const stored = JSON.parse(localStorage.getItem(V2_KEY) ?? '{}') as CourseChat
    assert.equal(stored.sessions[0]?.title, '阻尼运动是什么？')
    assert.equal(stored.sessions[0]?.messages[1]?.status, 'done')
    assert.equal(localStorage.getItem(V1_KEY), null, '不再写旧版键')
  })
  resetChatStore()
  assert.equal(loadCourseChat('course-1').sessions[0]?.messages.length, 2, '重置后从本机重新读出')
  resetChatStore()
})

test('chat-store: 进行中再发被拒；停止保留已流式文本并落盘 stopped；再问落在同一段会话', async () => {
  useLocalStorage()
  const mock = sseFetch(
    [
      { type: 'citations', requestId: 'req_1', citations: [citation] },
      { type: 'delta', text: '已经说了一半' },
    ],
    { holdOpen: true, gateAfter: 2 },
  )
  await withGlobalFetch(mock.fetchImpl, async () => {
    await ask('course-1', '阻尼运动是什么？', { context: askContext })
    await waitFor(() => currentMessages('course-1').at(-1)?.text === '已经说了一半')

    assert.equal(sendQuestion('course-1', '第二个问题'), null, '进行中不允许并发发送')

    stopStreaming('course-1')
    const stopped = currentMessages('course-1').at(-1)
    assert.equal(stopped?.status, 'stopped')
    assert.equal(stopped?.text, '已经说了一半')
    assert.equal(mock.aborted(), true)
    assert.equal(JSON.parse(localStorage.getItem(V2_KEY) ?? '{}').sessions[0].messages.at(-1).status, 'stopped')
    // 放开挂住的流：之后的流会正常结束（没有 done 事件，按失败收口）。
    mock.release()

    await ask('course-1', '重新问')
    await settle('course-1')
    const chat = getChatStoreSnapshot().byCourse['course-1']
    assert.equal(chat?.sessions.length, 1, '当前会话已有提问时接着聊，不另起会话')
    assert.equal(chat?.sessions[0]?.title, '阻尼运动是什么？', '标题仍是首问')
    assert.equal(chat?.sessions[0]?.messages.length, 4)
  })
  resetChatStore()
})

test('chat-store: 新对话中止在途流并落到空会话；切换会话后各写各的', async () => {
  useLocalStorage()
  const answerA = sseFetch([
    { type: 'citations', requestId: 'req_1', citations: [citation] },
    { type: 'delta', text: 'A 的回答' },
    { type: 'done', response: doneResponse },
  ])
  await withGlobalFetch(answerA.fetchImpl, async () => {
    await ask('course-1', '第一个问题')
    await waitFor(() => currentMessages('course-1').at(-1)?.status === 'done')
  })
  await settle('course-1')
  const idA = getChatStoreSnapshot().byCourse['course-1']?.currentId ?? ''
  assert.ok(idA !== '')

  const hanging = sseFetch([{ type: 'delta', text: 'B 流式内容' }], { holdOpen: true, gateAfter: 1 })
  await withGlobalFetch(hanging.fetchImpl, async () => {
    newSession('course-1')
    assert.equal(currentMessages('course-1').length, 0, '新对话落在空的当前会话上')
    assert.equal(getChatStoreSnapshot().byCourse['course-1']?.sessions.length, 1, '旧会话还在')

    await ask('course-1', '第二个问题')
    await waitFor(() => currentMessages('course-1').at(-1)?.text === 'B 流式内容')
    const idB = getChatStoreSnapshot().byCourse['course-1']?.currentId ?? ''
    assert.ok(idB !== '' && idB !== idA)

    // 回答还在流的时候点新对话：在途流中止、已流式文本保留为 stopped。
    newSession('course-1')
    const after = getChatStoreSnapshot().byCourse['course-1']
    assert.equal(after?.currentId, null)
    assert.equal(after?.sessions.length, 2)
    assert.equal(sessionOf('course-1', idB)?.messages.at(-1)?.status, 'stopped')
    assert.equal(sessionOf('course-1', idB)?.messages.at(-1)?.text, 'B 流式内容')
    assert.equal(hanging.aborted(), true)
  })
  resetChatStore()
  assert.equal(loadCourseChat('course-1').currentId, null, '新对话状态落盘')

  const answerC = sseFetch([
    { type: 'delta', text: 'C 的回答' },
    { type: 'done', response: doneResponse },
  ])
  await withGlobalFetch(answerC.fetchImpl, async () => {
    switchSession('course-1', idA)
    assert.equal(currentMessages('course-1').at(-1)?.text, 'A 的回答', '切回会话 A')
    assert.equal(JSON.parse(localStorage.getItem(V2_KEY) ?? '{}').currentId, idA)

    await ask('course-1', '第三个问题')
    await waitFor(() => currentMessages('course-1').at(-1)?.status === 'done')
    await settle('course-1')
    const chat = getChatStoreSnapshot().byCourse['course-1']
    assert.equal(chat?.sessions.length, 2, '在 A 里接着聊不新建会话')
    assert.equal(chat?.sessions[0]?.id, idA, '有新提问的会话挪到最前')
    assert.equal(sessionOf('course-1', idA)?.messages.length, 4)
    assert.equal(sessionOf('course-1', idA)?.title, '第一个问题')

    switchSession('course-1', 'not-a-session')
    assert.equal(getChatStoreSnapshot().byCourse['course-1']?.currentId, idA, '切到不存在的会话不动')
  })
  resetChatStore()
})

test('chat-store: 重命名（空白忽略、截到 40 字）；删除会话（删当前切到最近一段）', async () => {
  useLocalStorage()
  const done = sseFetch([{ type: 'delta', text: '回答' }, { type: 'done', response: doneResponse }])
  await withGlobalFetch(done.fetchImpl, async () => {
    await ask('course-1', '第一个问题')
    await settle('course-1')
    newSession('course-1')
    await ask('course-1', '第二个问题')
    await settle('course-1')
  })
  const chat = getChatStoreSnapshot().byCourse['course-1']
  const [idB, idA] = [chat?.sessions[0]?.id, chat?.sessions[1]?.id]
  assert.ok(idA !== undefined && idB !== undefined)
  assert.equal(chat?.currentId, idB)

  renameSession('course-1', idB, '  我的  笔记 ')
  assert.equal(sessionOf('course-1', idB)?.title, '我的 笔记')
  assert.equal(sessionOf('course-1', idB)?.renamed, true)
  renameSession('course-1', idB, '   ')
  assert.equal(sessionOf('course-1', idB)?.title, '我的 笔记', '空白改名忽略')
  renameSession('course-1', idB, '三'.repeat(60))
  assert.equal(sessionOf('course-1', idB)?.title, '三'.repeat(SESSION_TITLE_MAX))
  renameSession('course-1', 'not-a-session', '无效')
  assert.equal(JSON.parse(localStorage.getItem(V2_KEY) ?? '{}').sessions[0].title, '三'.repeat(SESSION_TITLE_MAX), '改名落盘')

  deleteSession('course-1', idA)
  assert.equal(getChatStoreSnapshot().byCourse['course-1']?.sessions.length, 1)
  assert.equal(getChatStoreSnapshot().byCourse['course-1']?.currentId, idB, '删的不是当前会话时当前不变')
  deleteSession('course-1', idB)
  const emptied = getChatStoreSnapshot().byCourse['course-1']
  assert.equal(emptied?.sessions.length, 0)
  assert.equal(emptied?.currentId, null, '删掉最后一段停在空的新对话')
  assert.deepEqual(currentMessages('course-1'), [])
  assert.equal(JSON.parse(localStorage.getItem(V2_KEY) ?? '{}').sessions.length, 0)
  assert.doesNotThrow(() => deleteSession('course-1', 'not-a-session'))
  resetChatStore()

  // 删的是当前会话且还有别的会话：切到最近的一段。
  await withGlobalFetch(done.fetchImpl, async () => {
    await ask('course-1', '第一个问题')
    await settle('course-1')
    newSession('course-1')
    await ask('course-1', '第二个问题')
    await settle('course-1')
  })
  const two = getChatStoreSnapshot().byCourse['course-1']
  deleteSession('course-1', two?.currentId ?? '')
  assert.equal(getChatStoreSnapshot().byCourse['course-1']?.currentId, two?.sessions[1]?.id)
  assert.equal(currentMessages('course-1').length, 2)
  resetChatStore()
})

test('chat-store: 超出会话上限时内存随落盘一起收敛——列表里不再有已被裁掉的会话', async () => {
  useLocalStorage()
  const overflow = CHAT_SESSIONS_PER_COURSE + 3
  const sessions = Array.from({ length: overflow }, (_value, index) => session(`s-${index}`, 100 - index))
  localStorage.setItem(V2_KEY, JSON.stringify({ sessions, currentId: 's-0' }))
  resetChatStore()
  assert.equal(loadCourseChat('course-1').sessions.length, overflow, '读出时不丢存量记录')

  newSession('course-1')
  assert.equal(getChatStoreSnapshot().byCourse['course-1']?.sessions.length, CHAT_SESSIONS_PER_COURSE, '落盘后内存同步收敛')
  assert.equal(getChatStoreSnapshot().byCourse['course-1']?.currentId, null)

  const done = sseFetch([{ type: 'delta', text: '回答' }, { type: 'done', response: doneResponse }])
  await withGlobalFetch(done.fetchImpl, async () => {
    await ask('course-1', '超上限后的新提问')
    await settle('course-1')
  })
  const chat = getChatStoreSnapshot().byCourse['course-1']
  assert.equal(chat?.sessions.length, CHAT_SESSIONS_PER_COURSE, '第 21 段落盘时再让出最旧的一段')
  assert.equal(chat?.sessions[0]?.title, '超上限后的新提问')
  assert.ok(chat?.sessions.some((item) => item.id === 's-0'), '原先停着的那段还在')
  assert.ok(!chat?.sessions.some((item) => item.id === 's-21') && !chat?.sessions.some((item) => item.id === 's-22'))
  assert.equal(JSON.parse(localStorage.getItem(V2_KEY) ?? '{}').sessions.length, CHAT_SESSIONS_PER_COURSE)
  resetChatStore()
  assert.deepEqual(
    loadCourseChat('course-1').sessions.map((item) => item.id),
    chat?.sessions.map((item) => item.id),
    '刷新后读出的列表与刷新前一致',
  )
  resetChatStore()
})

test('chat-store: 删除正在流式的会话——在途流中止、名额立刻让出、迟到事件不串到别的会话', async () => {
  useLocalStorage()
  const hanging = sseFetch([{ type: 'delta', text: '流式内容' }], { holdOpen: true, gateAfter: 1 })
  const done = sseFetch([{ type: 'delta', text: '新会话的回答' }, { type: 'done', response: doneResponse }])
  let calls = 0
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1
    return (calls === 1 ? hanging.fetchImpl : done.fetchImpl)(input, init)
  }) as typeof fetch
  await withGlobalFetch(fetchImpl, async () => {
    await ask('course-1', '会被删掉的问题')
    await waitFor(() => currentMessages('course-1').at(-1)?.text === '流式内容')
    const doomed = getChatStoreSnapshot().byCourse['course-1']?.currentId ?? ''
    assert.ok(doomed !== '')

    deleteSession('course-1', doomed)
    assert.equal(hanging.aborted(), true)
    assert.deepEqual(getChatStoreSnapshot().byCourse['course-1'], emptyCourseChat())

    await ask('course-1', '新会话的问题')
    await waitFor(() => currentMessages('course-1').at(-1)?.status === 'done')
    await settle('course-1')
    const chat = getChatStoreSnapshot().byCourse['course-1']
    assert.equal(chat?.sessions.length, 1)
    assert.equal(chat?.sessions[0]?.messages.length, 2, '被删会话的消息与迟到事件都没有残留')
    assert.equal(chat?.sessions[0]?.messages.at(-1)?.text, '新会话的回答')
  })
  resetChatStore()
})

test('chat-store: 失败标 failed + errorCode；重试复用同一幂等键与原上下文、不追加消息', async () => {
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
    const questionId = await ask('course-1', '阻尼运动是什么？', { context: askContext })
    await waitFor(() => currentMessages('course-1').at(-1)?.status === 'failed')
    await settle('course-1')
    const failed = currentMessages('course-1').at(-1)
    assert.equal(failed?.errorCode, 'quota_exhausted')
    assert.equal(failed?.errorMessage, '额度不足，请充值后继续')
    assert.equal(JSON.parse(localStorage.getItem(V2_KEY) ?? '{}').sessions[0].messages.at(-1).status, 'failed')

    assert.equal(retryAnswer('course-1', questionId), questionId)
    await waitFor(() => currentMessages('course-1').at(-1)?.status === 'done')

    assert.equal(attempt, 2)
    assert.deepEqual(ok.request()?.body, {
      question: '阻尼运动是什么？',
      idempotencyKey: panelAskIdempotencyKey(questionId),
      context: askContext,
    })
    const messages = currentMessages('course-1')
    assert.equal(messages.length, 2, '重试不追加新消息')
    assert.equal(messages[1]?.text, '重试后的回答')
    assert.equal(messages[1]?.errorCode, undefined)
    assert.equal(getChatStoreSnapshot().byCourse['course-1']?.sessions.length, 1)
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
    await ask('course-1', '会超时的问题')
    await waitFor(() => currentMessages('course-1').at(-1)?.status === 'failed')
    await settle('course-1')
    const failed = currentMessages('course-1').at(-1)
    assert.equal(failed?.errorCode, 'upstream_timeout')
  })

  const hanging = sseFetch([{ type: 'delta', text: '流式内容' }], { holdOpen: true, gateAfter: 1 })
  await withGlobalFetch(hanging.fetchImpl, async () => {
    await ask('course-1', '切课时还在流的问题')
    await waitFor(() => currentMessages('course-1').at(-1)?.text === '流式内容')
    abortChatStreams()
    const stopped = currentMessages('course-1').at(-1)
    assert.equal(stopped?.status, 'stopped')
    assert.equal(stopped?.text, '流式内容')
    assert.equal(hanging.aborted(), true)
    assert.equal(JSON.parse(localStorage.getItem(V2_KEY) ?? '{}').sessions[0].messages.at(-1).status, 'stopped')
  })
  resetChatStore()
})

test('chat-store: 懒加载本机对话（迁移旧记录）与 prefill 消费、订阅通知', () => {
  useLocalStorage()
  localStorage.setItem(
    V1_KEY,
    JSON.stringify([
      { id: 'm-1', role: 'user', text: '旧问题', questionId: 'q-0', status: 'done', createdAt: 1 },
      { id: 'm-2', role: 'assistant', text: '旧回答', questionId: 'q-0', status: 'streaming', createdAt: 2 },
    ]),
  )
  assert.equal(getChatStoreSnapshot().byCourse['course-1'], undefined, '未进入课程前不读盘')
  let notifications = 0
  const unsubscribe = subscribeChatStore(() => {
    notifications += 1
  })
  const loaded = loadCourseChat('course-1')
  assert.equal(loaded.sessions.length, 1)
  assert.equal(loaded.sessions[0]?.messages[1]?.status, 'stopped', '重启后回读把中断流标 stopped')
  assert.equal(loadCourseChat('course-1'), loaded, '缓存命中不重复加载')
  assert.deepEqual(currentMessages('course-1'), loaded.sessions[0]?.messages)
  assert.ok(notifications >= 1)

  setPrefill('这段内容：\n“引用原文”\n')
  const snapshot = getChatStoreSnapshot()
  assert.equal(snapshot.prefill?.text, '这段内容：\n“引用原文”\n')
  assert.equal(snapshot.prefill?.seq, 1)
  unsubscribe()
  resetChatStore()
  assert.equal(getChatStoreSnapshot().prefill, null)
  assert.deepEqual(getChatStoreSnapshot().byCourse, {})
})

