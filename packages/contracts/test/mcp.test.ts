import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  apiTokenCreatedView,
  apiTokenListResponse,
  createApiTokenRequest,
  createMcpServerRequest,
  idShape,
  mcpServerListResponse,
  testMcpServerRequest,
  updateMcpServerRequest,
} from '../src/index'

test('MCP 与 API 令牌 ID 形状', () => {
  assert.equal(idShape.apiToken.test('tok_0123456789abcdef'), true)
  assert.equal(idShape.apiToken.test('tok_short'), false)
  assert.equal(idShape.mcpServer.test('mcs_0123456789abcdef'), true)
  assert.equal(idShape.mcpServer.test('mcs_0123456789ABCDEF'), false)
})

test('createApiTokenRequest 默认只读权限并拒非法过期天数', () => {
  const parsed = createApiTokenRequest.parse({ name: 'Claude Code' })
  assert.equal(parsed.scope, 'read')
  assert.equal(parsed.description, '')
  assert.equal(parsed.expiresInDays, null)

  assert.equal(createApiTokenRequest.safeParse({ name: '  ' }).success, false)
  assert.equal(createApiTokenRequest.safeParse({ name: 'x', expiresInDays: 0 }).success, false)
  assert.equal(createApiTokenRequest.safeParse({ name: 'x', scope: 'admin' }).success, false)
})

test('apiTokenCreatedView 与 apiTokenListResponse 解析正常', () => {
  const token = {
    id: 'tok_0123456789abcdef',
    name: 'Claude Code',
    description: null,
    prefix: 'tsk_a1b2c3d4',
    scope: 'read' as const,
    ownerId: 'usr_0123456789abcdef',
    ownerName: 'admin',
    createdAt: '2026-12-13T00:00:00.000Z',
    lastUsedAt: null,
    expiresAt: null,
    revokedAt: null,
    active: true,
  }
  const created = apiTokenCreatedView.parse({ token, rawToken: 'tsk_secret123' })
  assert.equal(created.rawToken, 'tsk_secret123')

  const list = apiTokenListResponse.parse({
    items: [token],
    endpointPath: '/v1/mcp',
    tools: [{ name: 'list_courses', title: '列出课程', scope: 'read', description: '查询可见课程列表' }],
  })
  assert.equal(list.tools[0]?.scope, 'read')
})

test('createMcpServerRequest 默认双车道去重并拒空车道', () => {
  const created = createMcpServerRequest.parse({
    name: '外部文档库',
    url: 'https://mcp.example.com/mcp',
  })
  assert.equal(created.transport, 'streamable_http')
  assert.equal(created.authKind, 'none')
  assert.deepEqual(created.lanes, ['chat', 'section'])
  assert.equal(created.enabled, true)

  const deduped = createMcpServerRequest.parse({
    name: '去重验证',
    url: 'https://mcp.example.com/mcp',
    lanes: ['chat', 'chat'],
  })
  assert.deepEqual(deduped.lanes, ['chat'])

  assert.equal(
    createMcpServerRequest.safeParse({ name: '空车道', url: 'https://mcp.example.com', lanes: [] }).success,
    false,
  )
})

test('updateMcpServerRequest 必带正整数 revision，testMcpServerRequest 支持可选 serverId', () => {
  assert.equal(updateMcpServerRequest.safeParse({ enabled: false }).success, false)
  assert.equal(updateMcpServerRequest.safeParse({ revision: 0, enabled: false }).success, false)
  const upd = updateMcpServerRequest.parse({ revision: 2, enabled: false, lanes: ['section'] })
  assert.equal(upd.revision, 2)
  assert.deepEqual(upd.lanes, ['section'])

  const tested = testMcpServerRequest.parse({
    serverId: 'mcs_0123456789abcdef',
    transport: 'sse',
    url: 'http://127.0.0.1:9100/sse',
    authKind: 'bearer',
  })
  assert.equal(tested.authSecret, '')
  assert.equal(tested.serverId, 'mcs_0123456789abcdef')

  const list = mcpServerListResponse.parse({
    items: [
      {
        id: 'mcs_0123456789abcdef',
        name: '本地桩',
        transport: 'streamable_http',
        url: 'http://127.0.0.1:9100/mcp',
        authKind: 'none',
        authHint: null,
        hasSecret: false,
        lanes: ['chat', 'section'],
        enabled: true,
        tools: [{ name: 'echo' }],
        toolsRefreshedAt: '2026-12-13T00:00:00.000Z',
        lastTest: { ok: true, checkedAt: '2026-12-13T00:00:00.000Z', latencyMs: 12, toolCount: 1 },
        revision: 1,
        createdAt: '2026-12-13T00:00:00.000Z',
        updatedAt: '2026-12-13T00:00:00.000Z',
      },
    ],
  })
  assert.equal(list.items[0]?.tools[0]?.description, '')
})
