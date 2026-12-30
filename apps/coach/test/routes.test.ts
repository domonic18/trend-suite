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
  raw(): { status: number | undefined; headers: Record<string, string>; text: string; bytes: Buffer }
} {
  let status: number | undefined
  let headers: Record<string, string> = {}
  let text = ''
  let bytes = Buffer.alloc(0)
  let writableEnded = false
  const res = {
    get writableEnded() {
      return writableEnded
    },
    destroyed: false,
    writeHead(code: number, responseHeaders?: Record<string, string>) {
      status = code
      if (responseHeaders !== undefined) headers = { ...responseHeaders }
    },
    end(chunk?: string | Buffer) {
      if (typeof chunk === 'string') text += chunk
      else if (chunk !== undefined) bytes = Buffer.concat([bytes, chunk])
      writableEnded = true
    },
  } as unknown as ServerResponse
  return {
    res,
    read() {
      return { status, body: text === '' ? undefined : JSON.parse(text) }
    },
    raw() {
      return { status, headers, text, bytes }
    },
  }
}

function makeHarness(
  options: {
    fetchImpl?: typeof fetch
    fetchMedia?: typeof fetch
    reportError?: (error: unknown) => void
  } = {},
) {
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
  const fetchImpl = options.fetchImpl ?? ((async () =>
    new Response(JSON.stringify({ courses: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch)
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
    ...(options.fetchMedia === undefined ? {} : { fetchMedia: options.fetchMedia }),
    ...(options.reportError === undefined ? {} : { reportError: options.reportError }),
  })
  return { handler, status, credentials, cloud }
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const STUDENT = {
  id: 'usr_0123456789abcdef',
  username: 'xiaoming',
  role: 'student',
  displayName: null,
  courseAccess: false,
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

test('BFF: 参数非法、未知路由、旧问答与设备码入口移除、设置保存', async () => {
  const { handler } = makeHarness()

  const invalid = fakeResponse()
  await handler(fakeRequest('POST', '/auth/login', {}), invalid.res)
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

  // 登录改走账号口令：旧的设备码发起 / 轮询入口不再存在
  for (const [method, path] of [
    ['POST', '/auth/device/start'],
    ['POST', '/auth/device/poll'],
  ] as const) {
    const old = fakeResponse()
    await handler(fakeRequest(method, path, {}), old.res)
    assert.equal(old.read().status, 404, path)
  }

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

test('BFF: 学习位置只存在 Host 内存里；旧的会话状态读取入口随独立对话面移除', async () => {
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
  assert.deepEqual(saved.read(), { status: 200, body: { ok: true } })

  const read = fakeResponse()
  await handler(
    fakeRequest('GET', `/study/state?sessionId=${encodeURIComponent(sessionId)}`),
    read.res,
  )
  assert.equal(read.read().status, 404)
})

test('BFF: 账号口令登录 / 注册只把账号返回浏览器；设备 grant 只落本机凭据库', async () => {
  const issuedGrant = {
    deviceId: 'device-1',
    accessToken: 'access-1',
    refreshToken: 'refresh-1',
    expiresAt: new Date(NOW + 3600_000).toISOString(),
  }
  const upstream: string[] = []
  const bodies: unknown[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    upstream.push(String(input))
    bodies.push(typeof init?.body === 'string' ? JSON.parse(init.body) : undefined)
    return json({ token: 'web-session-token', expiresAt: 'x', user: STUDENT, grant: issuedGrant })
  }) as typeof fetch
  const { handler, credentials } = makeHarness({ fetchImpl })
  await credentials.deleteRecord()

  const login = fakeResponse()
  await handler(fakeRequest('POST', '/auth/login', { username: 'xiaoming', password: 'correct-horse' }), login.res)
  assert.equal(login.read().status, 200)
  assert.deepEqual(login.read().body, { user: STUDENT })
  assert.equal(JSON.stringify(login.read().body).includes('access-1'), false)
  assert.equal(upstream[0], 'https://cloud.example/v1/auth/login')
  assert.deepEqual(bodies[0], {
    username: 'xiaoming',
    password: 'correct-horse',
    deviceLabel: '趋势伴学 DSH 插件',
  })
  assert.deepEqual(await credentials.readRecord(), { kind: 'grant', payload: issuedGrant })

  const register = fakeResponse()
  await handler(fakeRequest('POST', '/auth/register', { username: 'newbie', password: 'correct-horse' }), register.res)
  assert.equal(register.read().status, 200)
  assert.deepEqual(register.read().body, { user: STUDENT })
  assert.equal(upstream[1], 'https://cloud.example/v1/auth/register')

  // 退出登录：吊销云端设备凭据并清掉本机 grant
  const logout = fakeResponse()
  await handler(fakeRequest('POST', '/auth/logout'), logout.res)
  assert.deepEqual(logout.read(), { status: 200, body: { ok: true } })
  assert.equal(upstream.at(-1), 'https://cloud.example/v1/auth/revoke')
  assert.equal(await credentials.readRecord(), undefined)
})

test('BFF: 登录失败按云端错误码透出（口令错误 401 / 账号停用 403），不落凭据', async () => {
  let reply = json({ error: { code: 'invalid_credentials', message: '用户名或口令不正确' } }, 401)
  const { handler, credentials } = makeHarness({
    fetchImpl: (async () => reply) as typeof fetch,
  })
  await credentials.deleteRecord()

  const wrong = fakeResponse()
  await handler(fakeRequest('POST', '/auth/login', { username: 'xiaoming', password: 'wrong' }), wrong.res)
  assert.equal(wrong.read().status, 401)
  assert.equal((wrong.read().body as { error: { code: string } }).error.code, 'invalid_credentials')

  reply = json({ error: { code: 'account_disabled', message: '账号已停用，请联系管理员' } }, 403)
  const disabled = fakeResponse()
  await handler(
    fakeRequest('POST', '/auth/register', { username: 'xiaoming', password: 'correct-horse' }),
    disabled.res,
  )
  assert.equal(disabled.read().status, 403)
  assert.equal((disabled.read().body as { error: { code: string } }).error.code, 'account_disabled')
  assert.equal(await credentials.readRecord(), undefined)
})

test('BFF: 课程权限未开通 → /courses 403 account_not_authorized 原样透出，登录凭据保留', async () => {
  const { handler, credentials } = makeHarness({
    fetchImpl: (async () =>
      json({ error: { code: 'account_not_authorized', message: '账号尚未开通学习权限' } }, 403)) as typeof fetch,
  })
  const call = fakeResponse()
  await handler(fakeRequest('GET', '/courses'), call.res)
  assert.equal(call.read().status, 403)
  assert.equal((call.read().body as { error: { code: string } }).error.code, 'account_not_authorized')
  assert.equal((await credentials.readRecord())?.kind, 'grant')
})

test('BFF: /study/context 缺省 sessionId 写入全局活动上下文；非法 sessionId 拒绝', async () => {
  const { handler } = makeHarness()
  const context = {
    courseId: 'course-1',
    courseTitle: '趋势的阻尼运动',
    sectionId: '1-1',
    sectionTitle: '趋势的定义',
    positionMs: 12000,
  }
  const saved = fakeResponse()
  await handler(fakeRequest('POST', '/study/context', { context }), saved.res)
  assert.equal(saved.read().status, 200)

  const emptyId = fakeResponse()
  await handler(fakeRequest('POST', '/study/context', { sessionId: '', context }), emptyId.res)
  assert.equal(emptyId.read().status, 200)

  const cleared = fakeResponse()
  await handler(fakeRequest('POST', '/study/context', { context: null }), cleared.res)
  assert.equal(cleared.read().status, 200)

  for (const body of [
    { sessionId: 42, context },
    { sessionId: 'x'.repeat(201), context },
    { sessionId: 'ses_1', context: { sectionTitle: 1 } },
  ]) {
    const bad = fakeResponse()
    await handler(fakeRequest('POST', '/study/context', body), bad.res)
    assert.equal(bad.read().status, 400, JSON.stringify(body).slice(0, 60))
    assert.equal((bad.read().body as { error: { code: string } }).error.code, 'invalid_request')
  }
})

test('BFF: /playback 把云端相对媒体地址改写成 Host 同源媒体代理地址', async () => {
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input)
    if (url === 'https://cloud.example/v1/catalog/sections/n14/playback') {
      return new Response(
        JSON.stringify({
          playback: {
            url: '/v1/media/hls/ast_1/index.m3u8?exp=1&sig=a',
            expiresAt: new Date(NOW + 3600_000).toISOString(),
            fromMs: 1000,
            toMs: 61000,
            segmentId: 'su_1',
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  const { handler } = makeHarness({ fetchImpl })
  const call = fakeResponse()
  await handler(
    fakeRequest('POST', '/sections/n14/playback', { courseId: 'c1', segmentId: 'su_1' }),
    call.res,
  )
  assert.equal(call.read().status, 200)
  assert.deepEqual(call.read().body, {
    playback: {
      url: '/trend-coach/api/media/v1/media/hls/ast_1/index.m3u8?exp=1&sig=a',
      expiresAt: new Date(NOW + 3600_000).toISOString(),
      fromMs: 1000,
      toMs: 61000,
      segmentId: 'su_1',
    },
  })
})

test('BFF: /account 按通用 sessionUser 校验——管理员 / 教师账号登录也要能看见自己是谁', async () => {
  const fetchImpl = (async (input: string | URL | Request) => {
    assert.equal(String(input), 'https://cloud.example/v1/auth/me')
    return new Response(
      JSON.stringify({
        user: { id: 'usr_0123456789abcdef', username: 'admin', role: 'admin', displayName: null, courseAccess: true },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch
  const { handler } = makeHarness({ fetchImpl })
  const call = fakeResponse()
  await handler(fakeRequest('GET', '/account'), call.res)
  assert.equal(call.read().status, 200)
  assert.deepEqual(call.read().body, {
    user: { id: 'usr_0123456789abcdef', username: 'admin', role: 'admin', displayName: null, courseAccess: true },
  })
})

test('BFF: /sections 把图示签名地址改写成 Host 媒体代理地址，内联 SVG 原样返回', async () => {
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input)
    if (url === 'https://cloud.example/v1/catalog/sections/n2?courseId=c1') {
      return new Response(
        JSON.stringify({
          section: {
            id: 'n2',
            courseId: 'c1',
            courseTitle: '趋势总论',
            title: '先解释盈亏再学习交易',
            order: 1,
            body: '# 标题',
            dslVersion: 3,
            clips: [],
            figures: [
              {
                id: 'fig_kf',
                url: '/v1/media/frames/ast_1/frame-1?exp=1&sig=a',
                svg: null,
                alt: '关键帧',
                caption: '关键帧',
              },
              {
                id: 'fig_svg',
                url: null,
                svg: '<svg></svg>',
                alt: '矢量图',
                caption: '矢量图',
              },
            ],
            widgets: [],
            updatedAt: new Date(NOW).toISOString(),
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    return new Response('{}', { status: 404 })
  }) as typeof fetch
  const { handler } = makeHarness({ fetchImpl })
  const call = fakeResponse()
  await handler(fakeRequest('GET', '/sections/n2?courseId=c1'), call.res)
  assert.equal(call.read().status, 200)
  const body = call.read().body as {
    section: {
      figures: Array<{ id: string; url: string | null; svg: string | null }>
    }
  }
  assert.equal(
    body.section.figures[0]?.url,
    '/trend-coach/api/media/v1/media/frames/ast_1/frame-1?exp=1&sig=a',
  )
  assert.equal(body.section.figures[1]?.url, null)
  assert.equal(body.section.figures[1]?.svg, '<svg></svg>')
})

test('BFF: 媒体代理放行图示成图与关键帧签名路径，其余路径 404', async () => {
  const upstream: string[] = []
  const fetchMedia = (async (input: string | URL | Request) => {
    upstream.push(String(input))
    return new Response(new Uint8Array([9, 8]), {
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
    })
  }) as typeof fetch
  const { handler } = makeHarness({ fetchMedia })

  const frame = fakeResponse()
  await handler(
    fakeRequest('GET', '/media/v1/media/frames/ast_1/frame-1?exp=1&sig=a'),
    frame.res,
  )
  assert.equal(frame.raw().status, 200)
  assert.equal(frame.raw().headers['content-type'], 'image/jpeg')
  assert.deepEqual([...frame.raw().bytes], [9, 8])

  const figure = fakeResponse()
  await handler(fakeRequest('GET', '/media/v1/media/figures/fig_1?exp=1&sig=b'), figure.res)
  assert.equal(figure.raw().status, 200)
  assert.deepEqual(upstream, [
    'https://cloud.example/v1/media/frames/ast_1/frame-1?exp=1&sig=a',
    'https://cloud.example/v1/media/figures/fig_1?exp=1&sig=b',
  ])

  for (const bad of [
    '/media/v1/media/frames/ast_1/frame-1/extra',
    '/media/v1/media/frames/ast_1',
    '/media/v1/media/figures/../sources/ast_1/source',
    '/media/v1/media/other/ast_1/x',
  ]) {
    const call = fakeResponse()
    await handler(fakeRequest('GET', bad), call.res)
    assert.equal(call.read().status, 404, bad)
  }
  assert.equal(upstream.length, 2, '非法路径不得发起上游请求')
})

test('BFF: 媒体代理转发 playlist，并把本地分片与 COS 分片 URI 都改写成同源代理', async () => {
  const upstream: string[] = []
  const playlist = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXTINF:7.680000,',
    'seg_00000.ts?exp=1&sig=a',
    '#EXTINF:7.680000,',
    'https://bucket-125.cos.ap-shanghai.myqcloud.com/hls/ast_1/seg_00001.ts?X-Amz-Signature=abc',
    '',
  ].join('\n')
  const fetchMedia = (async (input: string | URL | Request) => {
    upstream.push(String(input))
    return new Response(playlist, {
      status: 200,
      headers: { 'content-type': 'application/vnd.apple.mpegurl' },
    })
  }) as typeof fetch
  const { handler } = makeHarness({ fetchMedia })
  const call = fakeResponse()
  await handler(
    fakeRequest('GET', '/media/v1/media/hls/ast_1/index.m3u8?exp=1&sig=a'),
    call.res,
  )
  const raw = call.raw()
  assert.equal(raw.status, 200)
  assert.equal(raw.headers['content-type'], 'application/vnd.apple.mpegurl')
  assert.deepEqual(upstream, ['https://cloud.example/v1/media/hls/ast_1/index.m3u8?exp=1&sig=a'])
  const lines = raw.text.split('\n')
  assert.equal(lines[0], '#EXTM3U')
  assert.equal(lines[2], '#EXTINF:7.680000,')
  assert.equal(
    lines[3],
    '/trend-coach/api/media/v1/media/hls/ast_1/seg_00000.ts?exp=1&sig=a',
  )
  assert.equal(
    lines[5],
    `/trend-coach/api/media/remote?u=${encodeURIComponent('https://bucket-125.cos.ap-shanghai.myqcloud.com/hls/ast_1/seg_00001.ts?X-Amz-Signature=abc')}`,
  )
})

test('BFF: 媒体代理返回分片字节；远程分片只放行对象存储 hls 路径', async () => {
  const upstream: string[] = []
  const fetchMedia = (async (input: string | URL | Request) => {
    upstream.push(String(input))
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'content-type': 'video/mp2t' },
    })
  }) as typeof fetch
  const { handler } = makeHarness({ fetchMedia })

  const local = fakeResponse()
  await handler(
    fakeRequest('GET', '/media/v1/media/hls/ast_1/seg_00000.ts?exp=1&sig=a'),
    local.res,
  )
  assert.equal(local.raw().status, 200)
  assert.equal(local.raw().headers['content-type'], 'video/mp2t')
  assert.deepEqual([...local.raw().bytes], [1, 2, 3])

  const cosUrl =
    'https://bucket-125.cos.ap-shanghai.myqcloud.com/hls/ast_1/seg_00001.ts?X-Amz-Signature=abc'
  const remote = fakeResponse()
  await handler(
    fakeRequest('GET', `/media/remote?u=${encodeURIComponent(cosUrl)}`),
    remote.res,
  )
  assert.equal(remote.raw().status, 200)
  assert.deepEqual([...remote.raw().bytes], [1, 2, 3])
  assert.deepEqual(upstream, [
    'https://cloud.example/v1/media/hls/ast_1/seg_00000.ts?exp=1&sig=a',
    cosUrl,
  ])

  for (const bad of [
    'https://evil.example/hls/ast_1/seg.ts',
    'https://bucket.cos.ap-shanghai.myqcloud.com/sources/ast_1/source',
    'http://bucket.cos.ap-shanghai.myqcloud.com/hls/ast_1/seg.ts',
    'https://user:pass@bucket.cos.ap-shanghai.myqcloud.com/hls/ast_1/seg.ts',
  ]) {
    const call = fakeResponse()
    await handler(fakeRequest('GET', `/media/remote?u=${encodeURIComponent(bad)}`), call.res)
    assert.equal(call.read().status, 403, bad)
    assert.equal((call.read().body as { error: { code: string } }).error.code, 'forbidden')
  }
  assert.equal(upstream.length, 2, '非法远程地址不得发起上游请求')
})

test('BFF: /courses 把课程封面签名地址改写成 Host 媒体代理地址，无封面原样保留', async () => {
  const fetchImpl = (async (input: string | URL | Request) => {
    assert.equal(String(input), 'https://cloud.example/v1/catalog/courses')
    return new Response(
      JSON.stringify({
        courses: [
          {
            id: 'c1',
            title: '趋势总论',
            overview: null,
            coverUrl: '/v1/media/covers/c1?exp=1&sig=a',
            sectionCount: 2,
            completedSectionCount: 1,
            progress: 50,
            updatedAt: new Date(NOW).toISOString(),
          },
          {
            id: 'c2',
            title: '无封面课',
            overview: null,
            coverUrl: null,
            sectionCount: 0,
            completedSectionCount: 0,
            progress: 0,
            updatedAt: new Date(NOW).toISOString(),
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch
  const { handler } = makeHarness({ fetchImpl })
  const call = fakeResponse()
  await handler(fakeRequest('GET', '/courses'), call.res)
  assert.equal(call.read().status, 200)
  const body = call.read().body as { courses: Array<{ id: string; coverUrl?: string | null }> }
  assert.equal(body.courses[0]?.coverUrl, `${COACH_API_PREFIX}/media/v1/media/covers/c1?exp=1&sig=a`)
  assert.equal(body.courses[1]?.coverUrl, null)
})

test('BFF: 媒体代理放行课程封面签名路径，多余段 404', async () => {
  const upstream: string[] = []
  const fetchMedia = (async (input: string | URL | Request) => {
    upstream.push(String(input))
    return new Response(new Uint8Array([7]), {
      status: 200,
      headers: { 'content-type': 'image/png' },
    })
  }) as typeof fetch
  const { handler } = makeHarness({ fetchMedia })

  const cover = fakeResponse()
  await handler(fakeRequest('GET', '/media/v1/media/covers/crs_1?exp=1&sig=a'), cover.res)
  assert.equal(cover.raw().status, 200)
  assert.equal(cover.raw().headers['content-type'], 'image/png')
  assert.deepEqual(upstream, ['https://cloud.example/v1/media/covers/crs_1?exp=1&sig=a'])

  const bad = fakeResponse()
  await handler(fakeRequest('GET', '/media/v1/media/covers/crs_1/extra'), bad.res)
  assert.equal(bad.read().status, 404)
  assert.equal(upstream.length, 1, '非法路径不得发起上游请求')
})
