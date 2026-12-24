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
    if (call.url.endsWith('/v1/qa/ask')) {
      return json({ error: { code: 'quota_exhausted', message: '额度不足' } }, 409)
    }
    return new Response('<html>not here</html>', { status: 404 })
  })
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })

  await assert.rejects(
    cloud.ask({ question: '什么是趋势？', idempotencyKey: 'qa-test-0001' }),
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

test('设备轮询 approved 只把 grant 写入凭据记录，不返回给浏览器半边', async () => {
  const approved = grant()
  const store = memoryStore()
  const { fetchImpl, calls } = scriptedFetch((call) => {
    assert.equal(call.headers.authorization, undefined)
    return json({ status: 'approved', grant: approved })
  })
  const cloud = new CloudClient(store, BASE, { fetchImpl, now: () => NOW })
  const result = await cloud.pollDevice('device-code-1')
  assert.deepEqual(result, { status: 'approved' })
  assert.equal('grant' in result, false)
  assert.deepEqual(store.peek(), { kind: 'grant', payload: approved })
  assert.equal(calls[0]?.url, `${BASE}/v1/auth/device/token`)
  assert.deepEqual(calls[0]?.body, { deviceCode: 'device-code-1' })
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

