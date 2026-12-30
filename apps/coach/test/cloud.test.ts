import assert from 'node:assert/strict'
import test from 'node:test'
import type { StudentGrant } from '@trend-suite/contracts'
import { CloudClient } from '../src/host/cloud.js'
import type { CoachCredentialStore, CredentialRecordLike } from '../src/host/cloud.js'
import { CoachError } from '../src/host/errors.js'
import { normalizeCloudBaseUrl, resolveCoachConfig } from '../src/host/config.js'

const NOW = Date.UTC(2026, 11, 22, 10, 0, 0)
const BASE = 'https://cloud.example'

interface FakeStore extends CoachCredentialStore {
  peek(): CredentialRecordLike | undefined
}

function memoryStore(initial?: CredentialRecordLike): FakeStore {
  let record = initial
  return {
    async readRecord() {
      return record === undefined ? undefined : structuredClone(record)
    },
    async modifyRecord(_key, mutate) {
      record = await mutate(record === undefined ? undefined : structuredClone(record))
      return record === undefined ? undefined : structuredClone(record)
    },
    async deleteRecord() {
      record = undefined
    },
    peek() {
      return record
    },
  }
}

function grant(overrides: Partial<StudentGrant> = {}): StudentGrant {
  return {
    deviceId: 'device-1',
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    expiresAt: new Date(NOW + 60 * 60 * 1000).toISOString(),
    ...overrides,
  }
}

interface FetchCall {
  url: string
  method: string
  headers: Record<string, string>
  body: unknown
  signal: AbortSignal | undefined
}

function scriptedFetch(
  handler: (call: FetchCall, index: number) => Response | Promise<Response>,
): { fetchImpl: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: FetchCall = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      signal: init?.signal ?? undefined,
    }
    calls.push(call)
    return handler(call, calls.length - 1)
  }) as typeof fetch
  return { fetchImpl, calls }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function sseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(stream, {
    status,
    headers: { 'content-type': 'text/event-stream' },
  })
}

function splitEvery(text: string, size: number): string[] {
  const parts: string[] = []
  for (let index = 0; index < text.length; index += size) {
    parts.push(text.slice(index, index + size))
  }
  return parts
}

async function drain<T>(events: AsyncIterable<T>): Promise<T[]> {
  const collected: T[] = []
  for await (const event of events) collected.push(event)
  return collected
}

const QA_ANSWER = {
  requestId: 'qa_1',
  outcome: 'answered',
  answer: '趋势是方向。',
  citations: [
    {
      number: 1,
      segmentId: 'seg_1',
      label: '原片 00:08',
      courseId: 'course-1',
      sectionId: '1-1',
      sectionTitle: '趋势的定义',
    },
  ],
  nearest: [],
  usage: { charged: 1, balance: 19, unit: '次' },
}

function sseBody(options: { includeDone?: boolean } = {}): string {
  const includeDone = options.includeDone ?? true
  const frames = [
    `data: ${JSON.stringify({ type: 'citations', requestId: 'qa_1', citations: QA_ANSWER.citations })}\n\n`,
    `: keep-alive\n\n`,
    `data: ${JSON.stringify({ type: 'delta', text: '趋势' })}\n\n`,
    `data: {not json\n\n`,
    `data: ${JSON.stringify({ type: 'delta', text: '' })}\n\n`,
    `data: ${JSON.stringify({ type: 'delta', text: '是方向。' })}\n\n`,
  ]
  if (includeDone) frames.push(`data: ${JSON.stringify({ type: 'done', response: QA_ANSWER })}\n\n`)
  return frames.join('')
}

function course(id = 'course-1') {
  return {
    id,
    title: '趋势的阻尼运动',
    overview: null,
    sectionCount: 2,
    completedSectionCount: 0,
    progress: 0,
    updatedAt: new Date(NOW).toISOString(),
  }
}

test('距过期 <= 30 秒先续期，再用新 accessToken 请求并落到凭据记录', async () => {
  const old = grant({ expiresAt: new Date(NOW + 10_000).toISOString() })
  const next = grant({
    accessToken: 'access-2',
    refreshToken: 'refresh-2',
    expiresAt: new Date(NOW + 2 * 60 * 60 * 1000).toISOString(),
  })
  const store = memoryStore({ kind: 'grant', payload: old })
  const { fetchImpl, calls } = scriptedFetch((call) => {
    if (call.url.endsWith('/v1/auth/refresh')) return json({ grant: next })
    if (call.url.endsWith('/v1/catalog/courses')) return json({ courses: [course()] })
    throw new Error(`unexpected request ${call.url}`)
  })
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })

  const result = await cloud.listCourses()
  assert.equal(result.courses[0]?.id, 'course-1')
  assert.equal(calls.length, 2)
  assert.match(calls[0]!.url, /\/v1\/auth\/refresh$/)
  assert.equal(calls[0]!.headers.authorization, 'Bearer access-1')
  assert.equal(calls[0]!.headers['x-device-id'], 'device-1')
  assert.deepEqual(calls[0]!.body, { refreshToken: 'refresh-1' })
  assert.equal(calls[1]!.headers.authorization, 'Bearer access-2')
  assert.deepEqual(store.peek()?.payload, next)
})

test('401 只续期并重试一次；第二轮成功不重复扣请求预算', async () => {
  const old = grant()
  const next = grant({ accessToken: 'access-2', refreshToken: 'refresh-2' })
  const store = memoryStore({ kind: 'grant', payload: old })
  const { fetchImpl, calls } = scriptedFetch((call) => {
    if (call.url.endsWith('/v1/auth/refresh')) return json({ grant: next })
    if (call.url.endsWith('/v1/catalog/courses')) {
      const authorization = call.headers.authorization
      return authorization === 'Bearer access-1'
        ? json({ error: { code: 'unauthenticated', message: '令牌过期' } }, 401)
        : json({ courses: [] })
    }
    throw new Error(`unexpected request ${call.url}`)
  })
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })
  assert.deepEqual(await cloud.listCourses(), { courses: [] })
  assert.deepEqual(
    calls.map((call) => new URL(call.url).pathname),
    ['/v1/catalog/courses', '/v1/auth/refresh', '/v1/catalog/courses'],
  )
  assert.equal(calls.filter((call) => call.url.endsWith('/refresh')).length, 1)
})

test('刷新后仍 401 → auth_expired，且删除本地 grant', async () => {
  const old = grant()
  const store = memoryStore({ kind: 'grant', payload: old })
  const { fetchImpl, calls } = scriptedFetch((call) => {
    if (call.url.endsWith('/v1/auth/refresh')) {
      return json({ grant: grant({ accessToken: 'access-2' }) })
    }
    return json({ error: { code: 'unauthenticated', message: 'still invalid' } }, 401)
  })
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })
  await assert.rejects(cloud.me(), (error: unknown) => {
    assert.ok(error instanceof CoachError)
    assert.equal(error.code, 'auth_expired')
    assert.equal(error.httpStatus, 401)
    return true
  })
  assert.equal(store.peek(), undefined)
  assert.equal(calls.filter((call) => call.url.endsWith('/refresh')).length, 1)
})

test('403 设备不匹配不续期不重试，并清掉本地 grant', async () => {
  const store = memoryStore({ kind: 'grant', payload: grant() })
  const { fetchImpl, calls } = scriptedFetch(() =>
    json({ error: { code: 'device_mismatch', message: '设备不匹配' } }, 403),
  )
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })
  await assert.rejects(cloud.listCourses(), (error: unknown) => {
    assert.ok(error instanceof CoachError)
    assert.equal(error.code, 'device_mismatch')
    return true
  })
  assert.equal(calls.length, 1)
  assert.equal(store.peek(), undefined)
})

test('云端错误体只认字符串 code；非 JSON 404 按无码上游错误返回', async () => {
  const store = memoryStore({ kind: 'grant', payload: grant() })
  const { fetchImpl } = scriptedFetch((call) => {
    if (call.url.endsWith('/v1/catalog/courses')) return json({ courses: [] })
    if (call.url.endsWith('/v1/qa/ask/stream')) {
      return json({ error: { code: 'quota_exhausted', message: '额度不足' } }, 409)
    }
    return new Response('<html>not here</html>', { status: 404 })
  })
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })

  await assert.rejects(
    drain(cloud.streamAsk({ question: '什么是趋势？', idempotencyKey: 'qa-test-0001' })),
    (error: unknown) => {
      assert.ok(error instanceof CoachError)
      assert.equal(error.code, 'quota_exhausted')
      assert.equal(error.httpStatus, 409)
      assert.equal(error.message, '额度不足')
      return true
    },
  )
  await assert.rejects(cloud.getCourse('missing'), (error: unknown) => {
    assert.ok(error instanceof CoachError)
    assert.equal(error.code, 'upstream_error')
    assert.equal(error.httpStatus, 404)
    assert.match(error.message, /HTTP 404/)
    return true
  })
})

test('streamAsk：POST 建流带鉴权头，跨分块拼帧，坏帧/注释/契约不符帧跳过', async () => {
  const store = memoryStore({ kind: 'grant', payload: grant() })
  const { fetchImpl, calls } = scriptedFetch(() => sseResponse(splitEvery(sseBody(), 13)))
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })

  const events = await drain(
    cloud.streamAsk({ question: '什么是趋势？', idempotencyKey: 'qa-test-0001' }),
  )
  assert.deepEqual(
    events.map((event) => event.type),
    ['citations', 'delta', 'delta', 'done'],
  )
  assert.deepEqual(events[1], { type: 'delta', text: '趋势' })
  assert.deepEqual(events[2], { type: 'delta', text: '是方向。' })
  assert.equal(events[3]?.type === 'done' ? events[3].response.requestId : undefined, 'qa_1')

  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.url, `${BASE}/v1/qa/ask/stream`)
  assert.equal(calls[0]?.method, 'POST')
  assert.equal(calls[0]?.headers.accept, 'text/event-stream')
  assert.equal(calls[0]?.headers['content-type'], 'application/json')
  assert.equal(calls[0]?.headers.authorization, 'Bearer access-1')
  assert.equal(calls[0]?.headers['x-device-id'], 'device-1')
  assert.deepEqual(calls[0]?.body, { question: '什么是趋势？', idempotencyKey: 'qa-test-0001' })
})

test('streamAsk：401 续期后重试一次；刷新后仍 401 → auth_expired 并清 grant', async () => {
  const store = memoryStore({ kind: 'grant', payload: grant() })
  const next = grant({ accessToken: 'access-2', refreshToken: 'refresh-2' })
  const { fetchImpl, calls } = scriptedFetch((call) => {
    if (call.url.endsWith('/v1/auth/refresh')) return json({ grant: next })
    const authorization = call.headers.authorization
    return authorization === 'Bearer access-2'
      ? sseResponse([sseBody()])
      : json({ error: { code: 'unauthenticated', message: '令牌过期' } }, 401)
  })
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })
  const events = await drain(
    cloud.streamAsk({ question: '什么是趋势？', idempotencyKey: 'qa-test-0002' }),
  )
  assert.equal(events.at(-1)?.type, 'done')
  assert.deepEqual(
    calls.map((call) => new URL(call.url).pathname),
    ['/v1/qa/ask/stream', '/v1/auth/refresh', '/v1/qa/ask/stream'],
  )
  assert.equal(calls[2]?.headers.authorization, 'Bearer access-2')

  const failingStore = memoryStore({ kind: 'grant', payload: grant() })
  const failing = scriptedFetch((call) => {
    if (call.url.endsWith('/v1/auth/refresh')) {
      return json({ grant: grant({ accessToken: 'access-2' }) })
    }
    return json({ error: { code: 'unauthenticated', message: 'still invalid' } }, 401)
  })
  const failingCloud = new CloudClient(failingStore, BASE, {
    fetchImpl: failing.fetchImpl,
    now: () => NOW,
  })
  await assert.rejects(
    drain(failingCloud.streamAsk({ question: '什么是趋势？', idempotencyKey: 'qa-test-0003' })),
    (error: unknown) => {
      assert.ok(error instanceof CoachError)
      assert.equal(error.code, 'auth_expired')
      assert.equal(error.httpStatus, 401)
      return true
    },
  )
  assert.equal(failingStore.peek(), undefined)
  assert.equal(failing.calls.filter((call) => call.url.endsWith('/refresh')).length, 1)
})

test('streamAsk：403 不续期不重试，清 grant 并报 device_mismatch', async () => {
  const store = memoryStore({ kind: 'grant', payload: grant() })
  const { fetchImpl, calls } = scriptedFetch(() => json({ error: { code: 'forbidden', message: 'x' } }, 403))
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })
  await assert.rejects(
    drain(cloud.streamAsk({ question: '什么是趋势？', idempotencyKey: 'qa-test-0004' })),
    (error: unknown) => {
      assert.ok(error instanceof CoachError)
      assert.equal(error.code, 'device_mismatch')
      return true
    },
  )
  assert.equal(calls.length, 1)
  assert.equal(store.peek(), undefined)
})

test('streamAsk：调用方中止前不建流，流中中止报 aborted', async () => {
  const store = memoryStore({ kind: 'grant', payload: grant() })
  let fetched = 0
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    fetched += 1
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError')
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder()
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: 'delta', text: '趋势' })}\n\n`),
        )
        init?.signal?.addEventListener('abort', () => {
          controller.error(new DOMException('aborted', 'AbortError'))
        })
      },
    })
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }) as typeof fetch
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })

  const pre = new AbortController()
  pre.abort()
  await assert.rejects(
    drain(cloud.streamAsk({ question: '什么是趋势？', idempotencyKey: 'qa-test-0005' }, pre.signal)),
    (error: unknown) => {
      assert.ok(error instanceof CoachError)
      assert.equal(error.code, 'aborted')
      return true
    },
  )

  const live = new AbortController()
  const events = cloud.streamAsk(
    { question: '什么是趋势？', idempotencyKey: 'qa-test-0006' },
    live.signal,
  )
  const first = await events.next()
  assert.deepEqual(first, { done: false, value: { type: 'delta', text: '趋势' } })
  live.abort()
  await assert.rejects(events.next(), (error: unknown) => {
    assert.ok(error instanceof CoachError)
    assert.equal(error.code, 'aborted')
    return true
  })
  assert.equal(fetched >= 1, true)
})

test('streamAsk：流在中途断开（无中止）报 network_error', async () => {
  const store = memoryStore({ kind: 'grant', payload: grant() })
  const fetchImpl = (async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(`data: ${JSON.stringify({ type: 'delta', text: '趋势' })}\n\n`),
        )
        controller.error(new TypeError('connection reset'))
      },
    })
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }) as typeof fetch
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })
  await assert.rejects(
    drain(cloud.streamAsk({ question: '什么是趋势？', idempotencyKey: 'qa-test-0007' })),
    (error: unknown) => {
      assert.ok(error instanceof CoachError)
      assert.equal(error.code, 'network_error')
      return true
    },
  )
})

const STUDENT = {
  id: 'usr_0123456789abcdef',
  username: 'xiaoming',
  role: 'student',
  displayName: null,
  courseAccess: false,
} as const

test('账号口令登录 / 注册：带设备标签请求云端，只把 grant 写进凭据记录，Web 会话令牌不返回浏览器半边', async () => {
  const issued = grant()
  const store = memoryStore()
  const { fetchImpl, calls } = scriptedFetch((call) => {
    assert.equal(call.headers.authorization, undefined)
    return json({
      token: 'web-session-token',
      expiresAt: new Date(NOW + 1000).toISOString(),
      user: STUDENT,
      grant: issued,
    })
  })
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW, deviceLabel: '我的 Mac' })

  const user = await cloud.login('xiaoming', 'correct-horse')
  assert.deepEqual(user, { ...STUDENT })
  assert.equal(JSON.stringify(user).includes('web-session-token'), false)
  assert.deepEqual(store.peek(), { kind: 'grant', payload: issued })
  assert.equal(calls[0]?.url, `${BASE}/v1/auth/login`)
  assert.equal(calls[0]?.method, 'POST')
  assert.deepEqual(calls[0]?.body, {
    username: 'xiaoming',
    password: 'correct-horse',
    deviceLabel: '我的 Mac',
  })

  await cloud.register('newbie', 'correct-horse')
  assert.equal(calls[1]?.url, `${BASE}/v1/auth/register`)
  assert.deepEqual(calls[1]?.body, { username: 'newbie', password: 'correct-horse', deviceLabel: '我的 Mac' })
})

test('登录失败：口令错误 401 与账号停用 403 原样透出错误码，不落凭据', async () => {
  let reply = json({ error: { code: 'invalid_credentials', message: '用户名或口令不正确' } }, 401)
  const store = memoryStore()
  const { fetchImpl } = scriptedFetch(() => reply)
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })

  await assert.rejects(cloud.login('xiaoming', 'wrong-password'), (error: unknown) => {
    assert.ok(error instanceof CoachError)
    assert.equal(error.code, 'invalid_credentials')
    assert.equal(error.httpStatus, 401)
    return true
  })
  reply = json({ error: { code: 'account_disabled', message: '账号已停用，请联系管理员' } }, 403)
  await assert.rejects(cloud.login('xiaoming', 'correct-horse'), (error: unknown) => {
    assert.ok(error instanceof CoachError)
    assert.equal(error.code, 'account_disabled')
    assert.equal(error.httpStatus, 403)
    return true
  })
  assert.equal(store.peek(), undefined)
})

test('登录成功但云端没签发设备凭据（未升级云端）→ invalid_response，不落凭据', async () => {
  const store = memoryStore()
  const { fetchImpl } = scriptedFetch(() =>
    json({ token: 'web-session-token', expiresAt: 'x', user: STUDENT }),
  )
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })
  await assert.rejects(cloud.login('xiaoming', 'correct-horse'), (error: unknown) => {
    assert.ok(error instanceof CoachError)
    assert.equal(error.code, 'invalid_response')
    return true
  })
  assert.equal(store.peek(), undefined)
})

test('403 账号停用：不续期不重试，按 account_disabled 透出并清掉本机 grant', async () => {
  const store = memoryStore({ kind: 'grant', payload: grant() })
  const { fetchImpl, calls } = scriptedFetch(() =>
    json({ error: { code: 'account_disabled', message: '账号已停用，请联系管理员' } }, 403),
  )
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })
  await assert.rejects(cloud.listCourses(), (error: unknown) => {
    assert.ok(error instanceof CoachError)
    assert.equal(error.code, 'account_disabled')
    assert.equal(error.httpStatus, 403)
    return true
  })
  assert.equal(calls.length, 1)
  assert.equal(store.peek(), undefined)
})

test('403 课程权限未开通：不续期不重试，按 account_not_authorized 透出并保留本机 grant', async () => {
  const issued = grant()
  const store = memoryStore({ kind: 'grant', payload: issued })
  const { fetchImpl, calls } = scriptedFetch(() =>
    json({ error: { code: 'account_not_authorized', message: '账号尚未开通学习权限' } }, 403),
  )
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })
  await assert.rejects(cloud.listCourses(), (error: unknown) => {
    assert.ok(error instanceof CoachError)
    assert.equal(error.code, 'account_not_authorized')
    assert.equal(error.httpStatus, 403)
    return true
  })
  assert.equal(calls.length, 1)
  assert.deepEqual(store.peek(), { kind: 'grant', payload: issued })
})

test('登出即使云端吊销失败也删除本机 grant', async () => {
  const store = memoryStore({ kind: 'grant', payload: grant() })
  const { fetchImpl, calls } = scriptedFetch(() => {
    throw new TypeError('network down')
  })
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })
  await cloud.logout()
  assert.equal(store.peek(), undefined)
  assert.equal(calls[0]?.url, `${BASE}/v1/auth/revoke`)
})

test('云端地址配置归一化与默认回退', () => {
  assert.equal(normalizeCloudBaseUrl('https://example.test/'), 'https://example.test')
  assert.equal(normalizeCloudBaseUrl('https://example.test/base/'), 'https://example.test/base')
  assert.equal(normalizeCloudBaseUrl('http://127.0.0.1:3940/'), 'http://127.0.0.1:3940')
  assert.throws(() => normalizeCloudBaseUrl('http://example.test'), /HTTPS/)
  assert.throws(() => normalizeCloudBaseUrl('https://user:pass@example.test'), /用户名/)
  assert.throws(() => normalizeCloudBaseUrl('https://example.test/?x=1'), /查询参数/)
  const fallback = resolveCoachConfig({ cloudBaseUrl: 'not a url' })
  assert.equal(fallback.configError !== undefined, true)
  assert.match(fallback.cloudBaseUrl, /^https:\/\//)
  const good = resolveCoachConfig({ cloudBaseUrl: 'https://example.test/', requestTimeoutMs: 25000 })
  assert.equal(good.cloudBaseUrl, 'https://example.test')
  assert.equal(good.requestTimeoutMs, 25000)
  assert.equal(good.configError, undefined)
})

