import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { SessionUser } from '@trend-suite/contracts'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { db } from '@/server/lib/db'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { dispatchMcpRequest, handleMcpHttpPost, handleMcpMethodNotAllowed } from './server'
import { createApiToken, revokeApiToken } from './tokens'

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.RATE_LIMIT_MCP_PER_MINUTE = '4'

let producerA: SessionUser
let producerB: SessionUser
let adminUser: SessionUser
let courseAId = ''
let courseBId = ''

before(async () => {
  if (!url) return
  await resetTestDatabase()
  const a = await createAccount({ username: 'mcp_prod_a', password: 'Passw0rd!x', role: 'producer' })
  const b = await createAccount({ username: 'mcp_prod_b', password: 'Passw0rd!x', role: 'producer' })
  const adm = await createAccount({ username: 'mcp_admin', password: 'Passw0rd!x', role: 'admin' })
  producerA = { id: a.id, username: a.username, displayName: a.displayName, role: a.role, courseAccess: a.courseAccess }
  producerB = { id: b.id, username: b.username, displayName: b.displayName, role: b.role, courseAccess: b.courseAccess }
  adminUser = { id: adm.id, username: adm.username, displayName: adm.displayName, role: adm.role, courseAccess: adm.courseAccess }
  courseAId = (await createCourse(a.id, '甲老师的波段课')).id
  courseBId = (await createCourse(b.id, '乙老师的趋势课')).id
})

after(async () => {
  if (url) await db().end()
})

test('无状态 HTTP 方法限制与 JSON-RPC 基础握手/批处理拒绝', async () => {
  const disallowed = handleMcpMethodNotAllowed()
  assert.equal(disallowed.status, 405)
  assert.equal(disallowed.headers.get('allow'), 'POST')

  const dummyCtx = {
    actor: { id: 'usr_dummy', username: 'u', displayName: null, role: 'admin' } as SessionUser,
    scope: 'read' as const,
  }

  const init = await dispatchMcpRequest(
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
    dummyCtx,
  )
  assert.equal(init.status, 200)
  if (init.status === 200 && 'result' in init.body) {
    assert.equal((init.body.result as { protocolVersion: string }).protocolVersion, '2025-03-26')
  }

  const notif = await dispatchMcpRequest(
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    dummyCtx,
  )
  assert.equal(notif.status, 202)

  const ping = await dispatchMcpRequest({ jsonrpc: '2.0', id: 2, method: 'ping' }, dummyCtx)
  assert.equal(ping.status, 200)

  const batch = await dispatchMcpRequest([{ jsonrpc: '2.0', id: 1, method: 'ping' }], dummyCtx)
  assert.equal(batch.status, 400)
  if (batch.status === 400 && 'error' in batch.body) {
    assert.equal(batch.body.error.code, -32600)
  }

  const unknownTool = await dispatchMcpRequest(
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'no_such_tool', arguments: {} } },
    dummyCtx,
  )
  assert.equal(unknownTool.status, 200)
  if (unknownTool.status === 200 && 'error' in unknownTool.body) {
    assert.equal(unknownTool.body.error.code, -32601)
  }
})

test('对外 MCP 严格按 read/read_write 与课程归属隔离权限', { skip }, async () => {
  const readList = await dispatchMcpRequest(
    { jsonrpc: '2.0', id: 10, method: 'tools/list' },
    { actor: producerA, scope: 'read' },
  )
  assert.equal(readList.status, 200)
  const readTools =
    readList.status === 200 && 'result' in readList.body
      ? (readList.body.result as { tools: Array<{ name: string }> }).tools
      : []
  assert.equal(readTools.length, 7)
  assert.ok(!readTools.some((t) => t.name === 'apply_outline_tweak'))

  const rwList = await dispatchMcpRequest(
    { jsonrpc: '2.0', id: 11, method: 'tools/list' },
    { actor: producerA, scope: 'read_write' },
  )
  const rwTools =
    rwList.status === 200 && 'result' in rwList.body
      ? (rwList.body.result as { tools: Array<{ name: string }> }).tools
      : []
  assert.equal(rwTools.length, 12)

  // producerA list_courses 仅见自己的课；admin 可见两门课
  const prodCourses = await dispatchMcpRequest(
    { jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'list_courses', arguments: {} } },
    { actor: producerA, scope: 'read' },
  )
  assert.equal(prodCourses.status, 200)
  const prodText =
    prodCourses.status === 200 && 'result' in prodCourses.body
      ? (prodCourses.body.result as { content: Array<{ text: string }> }).content[0]?.text ?? ''
      : ''
  assert.ok(prodText.includes(courseAId))
  assert.ok(!prodText.includes(courseBId))

  const adminCourses = await dispatchMcpRequest(
    { jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'list_courses', arguments: {} } },
    { actor: adminUser, scope: 'read' },
  )
  const adminText =
    adminCourses.status === 200 && 'result' in adminCourses.body
      ? (adminCourses.body.result as { content: Array<{ text: string }> }).content[0]?.text ?? ''
      : ''
  assert.ok(adminText.includes(courseAId) && adminText.includes(courseBId))

  // producerA 跨课读取 producerB 的课程 → isError: true
  const crossRead = await dispatchMcpRequest(
    {
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { name: 'get_course_plan', arguments: { courseId: courseBId } },
    },
    { actor: producerA, scope: 'read' },
  )
  assert.equal(crossRead.status, 200)
  if (crossRead.status === 200 && 'result' in crossRead.body) {
    assert.equal((crossRead.body.result as { isError?: boolean }).isError, true)
  }

  // 只读令牌调写工具 → isError: true 拒绝
  const deniedWrite = await dispatchMcpRequest(
    {
      jsonrpc: '2.0',
      id: 15,
      method: 'tools/call',
      params: { name: 'stop_production', arguments: { courseId: courseAId } },
    },
    { actor: producerA, scope: 'read' },
  )
  if (deniedWrite.status === 200 && 'result' in deniedWrite.body) {
    const res = deniedWrite.body.result as { isError?: boolean; content: Array<{ text: string }> }
    assert.equal(res.isError, true)
    assert.match(res.content[0]?.text ?? '', /read_write/)
  }

  // 读写令牌跨课写 producerB 的课程 → 仍被 requireOwnedCourse 拦截
  const crossWrite = await dispatchMcpRequest(
    {
      jsonrpc: '2.0',
      id: 16,
      method: 'tools/call',
      params: { name: 'stop_production', arguments: { courseId: courseBId } },
    },
    { actor: producerA, scope: 'read_write' },
  )
  if (crossWrite.status === 200 && 'result' in crossWrite.body) {
    assert.equal((crossWrite.body.result as { isError?: boolean }).isError, true)
  }
})

test('handleMcpHttpPost 完整走通 401 鉴权、JSON 调用与吊销后 401', { skip }, async () => {
  const noAuthRes = await handleMcpHttpPost(
    new Request('http://127.0.0.1/v1/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    }),
  )
  assert.equal(noAuthRes.status, 401)

  const created = await createApiToken(producerB, { name: 'HTTP E2E 令牌', scope: 'read' })

  const badJsonRes = await handleMcpHttpPost(
    new Request('http://127.0.0.1/v1/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${created.rawToken}`,
      },
      body: '{invalid-json',
    }),
  )
  assert.equal(badJsonRes.status, 400)

  const okRes = await handleMcpHttpPost(
    new Request('http://127.0.0.1/v1/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${created.rawToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: { name: 'list_courses', arguments: {} },
      }),
    }),
  )
  assert.equal(okRes.status, 200)
  const payload = (await okRes.json()) as { result: { content: Array<{ text: string }> } }
  assert.ok(payload.result.content[0]?.text.includes(courseBId))

  await revokeApiToken(created.token.id)

  const revokedRes = await handleMcpHttpPost(
    new Request('http://127.0.0.1/v1/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${created.rawToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 22, method: 'ping' }),
    }),
  )
  assert.equal(revokedRes.status, 401)
})

test('handleMcpHttpPost 按令牌限流，超限返回 429 与 Retry-After', { skip }, async () => {
  const tok = await createApiToken(adminUser, { name: '限流测试令牌', scope: 'read' })
  const makeReq = (id: number) =>
    new Request('http://127.0.0.1/v1/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tok.rawToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method: 'ping' }),
    })

  for (let i = 1; i <= 4; i++) {
    const res = await handleMcpHttpPost(makeReq(i))
    assert.equal(res.status, 200)
  }
  const limited = await handleMcpHttpPost(makeReq(5))
  assert.equal(limited.status, 429)
  assert.ok(Number(limited.headers.get('retry-after')) >= 1)
})
