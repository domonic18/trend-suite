import assert from 'node:assert/strict'
import test from 'node:test'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { CloudClient } from '../src/host/cloud.js'
import { createCoachRouteHandler } from '../src/host/routes.js'
import type { CredentialRecordLike } from '../src/host/cloud.js'
import { StudyStore } from '../src/host/study.js'
import type { CoachStatus } from '../src/shared/model.js'
import { COACH_API_PREFIX } from '../src/shared/model.js'

const NOW = Date.UTC(2026, 11, 22, 10, 0, 0)

function fakeRequest(method: string, path: string, body?: unknown): IncomingMessage {
  const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body))
  return {
    method,
    url: `${COACH_API_PREFIX}${path}`,
    async *[Symbol.asyncIterator]() {
      if (bytes !== undefined) yield bytes
    },
  } as unknown as IncomingMessage
}

function fakeResponse(): {
  res: ServerResponse
  read(): { status: number | undefined; body: unknown }
} {
  let status: number | undefined
  let text = ''
  let writableEnded = false
  const res = {
    get writableEnded() {
      return writableEnded
    },
    destroyed: false,
    writeHead(code: number) {
      status = code
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) text += String(chunk)
      writableEnded = true
    },
  } as unknown as ServerResponse
  return {
    res,
    read() {
      return { status, body: text === '' ? undefined : JSON.parse(text) }
    },
  }
}

function makeHarness() {
  let record: CredentialRecordLike | undefined = {
    kind: 'grant',
    payload: {
      deviceId: 'device-1',
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: new Date(NOW + 3600_000).toISOString(),
    },
  }
  const credentials = {
    async readRecord() {
      return record === undefined ? undefined : structuredClone(record)
    },
    async modifyRecord(
      _key: never,
      mutate: (current: CredentialRecordLike | undefined) => Promise<CredentialRecordLike>,
    ) {
      record = await mutate(record === undefined ? undefined : structuredClone(record))
      return record
    },
    async deleteRecord() {
      record = undefined
    },
  }
  const fetchImpl = (async () =>
    new Response(JSON.stringify({ courses: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch
  const cloud = new CloudClient(credentials, 'https://cloud.example', {
    fetchImpl,
    now: () => NOW,
  })
  const status: CoachStatus = {
    signedIn: true,
    cloudBaseUrl: 'https://cloud.example',
    protocolVersion: 1,
    canConfigure: true,
  }
  const handler = createCoachRouteHandler({
    cloud,
    study: new StudyStore(),
    getStatus: async () => status,
    saveCloudBaseUrl: async (input) => {
      if (input !== 'https://next.example') throw new Error('unexpected input')
      return input
    },
  })
  return { handler, status, credentials, cloud }
}

test('BFF: /status 只返回状态；/courses 走云端的鉴权请求', async () => {
  const { handler } = makeHarness()
  const statusCall = fakeResponse()
  await handler(fakeRequest('GET', '/status'), statusCall.res)
  assert.equal(statusCall.read().status, 200)
  assert.deepEqual(statusCall.read().body, {
    signedIn: true,
    cloudBaseUrl: 'https://cloud.example',
    protocolVersion: 1,
    canConfigure: true,
  })

  const coursesCall = fakeResponse()
  await handler(fakeRequest('GET', '/courses'), coursesCall.res)
  assert.equal(coursesCall.read().status, 200)
  assert.deepEqual(coursesCall.read().body, { courses: [] })
})

test('BFF: 参数非法、未知路由、旧问答入口移除与设置保存', async () => {
  const { handler } = makeHarness()

  const invalid = fakeResponse()
  await handler(fakeRequest('POST', '/auth/device/poll', {}), invalid.res)
  assert.equal(invalid.read().status, 400)
  assert.equal(
    (invalid.read().body as { error: { code: string } }).error.code,
    'invalid_request',
  )

  const missing = fakeResponse()
  await handler(fakeRequest('GET', '/nope'), missing.res)
  assert.equal(missing.read().status, 404)
  assert.equal(
    (missing.read().body as { error: { code: string } }).error.code,
    'not_found',
  )

  const oldQa = fakeResponse()
  await handler(
    fakeRequest('POST', '/qa', { question: '测试', idempotencyKey: 'qa-test-1' }),
    oldQa.res,
  )
  assert.equal(oldQa.read().status, 404)

  const settings = fakeResponse()
  await handler(fakeRequest('POST', '/settings', { cloudBaseUrl: 'https://next.example' }), settings.res)
  assert.deepEqual(settings.read(), {
    status: 200,
    body: { ok: true, cloudBaseUrl: 'https://next.example' },
  })
})

test('BFF: 未登录时权限错误映射到 401，不泄露堆栈', async () => {
  const { handler, credentials } = makeHarness()
  await credentials.deleteRecord()
  const call = fakeResponse()
  await handler(fakeRequest('GET', '/courses'), call.res)
  assert.equal(call.read().status, 401)
  const body = call.read().body as { error: { code: string; message: string } }
  assert.equal(body.error.code, 'not_signed_in')
  assert.equal(JSON.stringify(body).includes('stack'), false)
})

test('BFF: 学习位置只按 session 存在 Host 内存里；状态可读回', async () => {
  const { handler } = makeHarness()
  const sessionId = 'ses_study_context_test'
  const context = {
    courseId: 'course-1',
    courseTitle: '趋势的阻尼运动',
    sectionId: '1-1',
    sectionTitle: '趋势的定义',
  }
  const saved = fakeResponse()
  await handler(fakeRequest('POST', '/study/context', { sessionId, context }), saved.res)
  assert.equal(saved.read().status, 200)

  const read = fakeResponse()
  await handler(
    fakeRequest('GET', `/study/state?sessionId=${encodeURIComponent(sessionId)}`),
    read.res,
  )
  assert.equal(read.read().status, 200)
  assert.deepEqual(read.read().body, { context })

  const cleared = fakeResponse()
  await handler(fakeRequest('POST', '/study/context', { sessionId, context: null }), cleared.res)
  const after = fakeResponse()
  await handler(
    fakeRequest('GET', `/study/state?sessionId=${encodeURIComponent(sessionId)}`),
    after.res,
  )
  assert.deepEqual(after.read().body, {})
})
