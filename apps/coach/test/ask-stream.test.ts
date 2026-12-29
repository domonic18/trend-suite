import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { CloudClient } from '../src/host/cloud.js'
import type { CoachCredentialStore, CredentialRecordLike } from '../src/host/cloud.js'
import { pipeAskStream } from '../src/host/ask-stream.js'
import { createCoachRouteHandler } from '../src/host/routes.js'
import { StudyStore } from '../src/host/study.js'
import { COACH_API_PREFIX } from '../src/shared/model.js'
import type { CoachStatus } from '../src/shared/model.js'
import { encodeSseEvent } from '../src/shared/sse.js'

const NOW = Date.UTC(2026, 11, 22, 10, 0, 0)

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

const askBody = {
  question: '阻尼运动是什么？',
  idempotencyKey: 'coach-ask:panel:q-1',
  context: { courseId: 'course-1', sectionId: '1-2', sectionTitle: '阻尼运动的节奏' },
}

interface Harness {
  url: string
  calls: { url: string; body: unknown; headers: Record<string, string> }[]
  credentials: { peek(): CredentialRecordLike | undefined }
  close(): Promise<void>
}

async function startHarness(fetchImpl: typeof fetch): Promise<Harness> {
  let record: CredentialRecordLike | undefined = {
    kind: 'grant',
    payload: {
      deviceId: 'device-1',
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: new Date(NOW + 3600_000).toISOString(),
    },
  }
  const credentials: CoachCredentialStore & { peek(): CredentialRecordLike | undefined } = {
    async readRecord() {
      return record === undefined ? undefined : structuredClone(record)
    },
    async modifyRecord(_key, mutate) {
      record = await mutate(record === undefined ? undefined : structuredClone(record))
      return record
    },
    async deleteRecord() {
      record = undefined
    },
    peek() {
      return record
    },
  }
  const calls: Harness['calls'] = []
  const recordingFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
    })
    return fetchImpl(input, init)
  }) as typeof fetch
  const cloud = new CloudClient(credentials, 'https://cloud.example', {
    fetchImpl: recordingFetch,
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
    saveCloudBaseUrl: async () => {
      throw new Error('unused in ask-stream tests')
    },
  })
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    url: `http://127.0.0.1:${port}${COACH_API_PREFIX}`,
    calls,
    credentials,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

function sseResponse(events: unknown[], init?: ResponseInit): Response {
  return new Response(events.map((event) => encodeSseEvent(event as never)).join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
    ...init,
  })
}

async function postAsk(url: string, body: unknown, init?: RequestInit): Promise<Response> {
  return fetch(`${url}/ask/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...init,
  })
}

test('ask/stream: 正常流原样转发事件帧，上游带幂等键与学习上下文', async () => {
  const events = [
    { type: 'citations', requestId: 'req_1', citations: [citation] },
    { type: 'delta', text: '阻尼' },
    { type: 'delta', text: '运动' },
    { type: 'done', response: doneResponse },
  ]
  const harness = await startHarness(async () => sseResponse(events))
  try {
    const response = await postAsk(harness.url, askBody)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'text/event-stream; charset=utf-8')
    assert.equal(response.headers.get('cache-control'), 'no-store, no-transform')
    const text = await response.text()
    assert.equal(text, events.map((event) => encodeSseEvent(event as never)).join(''))

    assert.equal(harness.calls.length, 1)
    assert.equal(harness.calls[0]!.url, 'https://cloud.example/v1/qa/ask/stream')
    assert.deepEqual(harness.calls[0]!.body, askBody)
    assert.equal(harness.calls[0]!.headers.authorization, 'Bearer access-1')
    assert.equal(harness.calls[0]!.headers['x-device-id'], 'device-1')
  } finally {
    await harness.close()
  }
})

test('ask/stream: 建流前 409 走 JSON 错误（quota_exhausted），不提交 SSE 头', async () => {
  const harness = await startHarness(
    async () =>
      new Response(JSON.stringify({ error: { code: 'quota_exhausted', message: '额度不足，请充值后继续' } }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
  )
  try {
    const response = await postAsk(harness.url, askBody)
    assert.equal(response.status, 409)
    assert.match(response.headers.get('content-type') ?? '', /application\/json/)
    const body = (await response.json()) as { error: { code: string; message: string } }
    assert.equal(body.error.code, 'quota_exhausted')
  } finally {
    await harness.close()
  }
})

test('ask/stream: 请求体非法 400；未登录 401；设备不匹配 403 并清凭据', async () => {
  const harness = await startHarness(async () =>
    new Response(JSON.stringify({ error: { code: 'device_mismatch', message: '设备与令牌不匹配' } }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    }),
  )
  try {
    const invalid = await postAsk(harness.url, { question: '', idempotencyKey: 'coach-ask:panel:q-1' })
    assert.equal(invalid.status, 400)
    assert.equal(((await invalid.json()) as { error: { code: string } }).error.code, 'invalid_request')
    assert.equal(harness.calls.length, 0)

    const forbidden = await postAsk(harness.url, askBody)
    assert.equal(forbidden.status, 403)
    assert.equal(((await forbidden.json()) as { error: { code: string } }).error.code, 'device_mismatch')
    assert.equal(harness.credentials.peek(), undefined)

    const anonymous = await postAsk(harness.url, askBody)
    assert.equal(anonymous.status, 401)
    assert.equal(((await anonymous.json()) as { error: { code: string } }).error.code, 'not_signed_in')
  } finally {
    await harness.close()
  }
})

test('ask/stream: 流中 error 事件照传后结束，不追加合成错误', async () => {
  const harness = await startHarness(async () =>
    sseResponse([
      { type: 'citations', requestId: 'req_1', citations: [citation] },
      { type: 'error', code: 'upstream_timeout', message: '模型响应超时' },
    ]),
  )
  try {
    const response = await postAsk(harness.url, askBody)
    assert.equal(response.status, 200)
    const frames = (await response.text()).split('\n\n').filter((frame) => frame.trim() !== '')
    assert.equal(frames.length, 2)
    assert.deepEqual(JSON.parse(frames[0]!.slice(5)), {
      type: 'citations',
      requestId: 'req_1',
      citations: [citation],
    })
    assert.deepEqual(JSON.parse(frames[1]!.slice(5)), {
      type: 'error',
      code: 'upstream_timeout',
      message: '模型响应超时',
    })
  } finally {
    await harness.close()
  }
})

test('ask/stream: 流结束未收到 done 时补合成 invalid_response 错误事件', async () => {
  const harness = await startHarness(async () =>
    sseResponse([
      { type: 'citations', requestId: 'req_1', citations: [citation] },
      { type: 'delta', text: '只说了一半' },
    ]),
  )
  try {
    const response = await postAsk(harness.url, askBody)
    assert.equal(response.status, 200)
    const frames = (await response.text()).split('\n\n').filter((frame) => frame.trim() !== '')
    assert.equal(frames.length, 3)
    const last = JSON.parse(frames[2]!.slice(5)) as { type: string; code: string }
    assert.equal(last.type, 'error')
    assert.equal(last.code, 'invalid_response')
  } finally {
    await harness.close()
  }
})

test('ask/stream: 客户端断开 → abort 传进上游 streamAsk，生成器被收尾（不扣费语义）', async () => {
  let signalSeen: AbortSignal | undefined
  let generatorClosed = false
  const cloud = {
    async *streamAsk(
      _input: unknown,
      signal?: AbortSignal,
    ): AsyncGenerator<{ type: 'citations'; requestId: string; citations: (typeof citation)[] }> {
      signalSeen = signal
      try {
        yield { type: 'citations', requestId: 'req_1', citations: [citation] }
        await new Promise<void>((resolve) => {
          if (signal?.aborted) resolve()
          else signal?.addEventListener('abort', () => resolve(), { once: true })
        })
      } finally {
        generatorClosed = true
      }
    },
  }
  const server = createServer((req, res) => {
    req.resume()
    void pipeAskStream({ res, cloud: cloud as never, input: askBody })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  try {
    const controller = new AbortController()
    const response = await fetch(`http://127.0.0.1:${port}/ask/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(askBody),
      signal: controller.signal,
    })
    assert.equal(response.status, 200)
    const reader = response.body!.getReader()
    const first = await reader.read()
    assert.equal(first.done, false)
    assert.match(new TextDecoder().decode(first.value), /"type":"citations"/)
    controller.abort()
    await reader.read().catch(() => undefined)

    const deadline = Date.now() + 3000
    while (!(signalSeen?.aborted === true && generatorClosed) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.equal(signalSeen?.aborted, true)
    assert.equal(generatorClosed, true)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
