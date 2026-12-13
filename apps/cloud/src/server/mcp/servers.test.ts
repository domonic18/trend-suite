import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { createAccount } from '@/server/accounts/service'
import { db, queryOne } from '@/server/lib/db'
import { HttpError } from '@/server/lib/http'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import {
  createMcpServer,
  deleteMcpServer,
  listEnabledMcpServerRows,
  listMcpServers,
  refreshMcpServerTools,
  testMcpServerConnection,
  updateMcpServer,
} from './servers'

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

let stubUrl = ''
let stubServer: ReturnType<typeof createServer>
let adminId = ''
const EXPECTED_BEARER = 'Bearer local-stub-secret-8899'

before(async () => {
  stubServer = createServer(async (req, res) => {
    if (req.headers.authorization !== EXPECTED_BEARER) {
      res.writeHead(401).end('unauthorized')
      return
    }
    const body = JSON.parse(await readBody(req)) as { id?: number; method: string }
    if (body.method === 'notifications/initialized') {
      res.writeHead(202).end()
      return
    }
    if (body.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            protocolVersion: '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'db-stub', version: '2.0' },
          },
        }),
      )
      return
    }
    if (body.method === 'tools/list') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            tools: [
              {
                name: 'fetch_indicator',
                description: '获取指标说明',
                inputSchema: {
                  type: 'object',
                  properties: { code: { type: 'string' } },
                  required: ['code'],
                },
              },
            ],
          },
        }),
      )
      return
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((resolve) => stubServer.listen(0, '127.0.0.1', resolve))
  const addr = stubServer.address() as AddressInfo
  stubUrl = `http://127.0.0.1:${addr.port}/mcp`

  if (!url) return
  await resetTestDatabase()
  const admin = await createAccount({ username: 'mcs_admin', password: 'Passw0rd!x', role: 'admin' })
  adminId = admin.id
})

after(async () => {
  stubServer.closeAllConnections()
  await new Promise<void>((resolve) => stubServer.close(() => resolve()))
  if (url) await db().end()
})

test('先测后存不落库；保存加密存储、留空保留密文、乐观锁 409、刷新工具与车道过滤', { skip }, async () => {
  // 1. 先测后存：不落库
  const probe = await testMcpServerConnection({
    transport: 'streamable_http',
    url: stubUrl,
    authKind: 'bearer',
    authSecret: 'local-stub-secret-8899',
  })
  assert.equal(probe.ok, true)
  assert.equal(probe.toolCount, 1)
  assert.equal((await listMcpServers()).length, 0)

  // 2. 创建并验证密文存库与脱敏视图
  const created = await createMcpServer(adminId, {
    name: '指标知识库',
    transport: 'streamable_http',
    url: stubUrl,
    authKind: 'bearer',
    authSecret: 'local-stub-secret-8899',
    lanes: ['chat'],
    enabled: true,
  })
  assert.equal(created.hasSecret, true)
  assert.ok(created.authHint && !created.authHint.includes('local-stub-secret-8899'))
  assert.deepEqual(created.lanes, ['chat'])
  assert.equal(created.revision, 1)

  const dbRow = await queryOne<{ auth_secret: string | null }>(
    `SELECT auth_secret FROM mcp_servers WHERE id = $1`,
    [created.id],
  )
  assert.ok(dbRow?.auth_secret)
  assert.notEqual(dbRow.auth_secret, 'local-stub-secret-8899')

  // 3. 刷新工具清单（内部解密保存的密文）
  const refreshed = await refreshMcpServerTools(created.id)
  assert.equal(refreshed.lastTest?.ok, true)
  assert.equal(refreshed.tools.length, 1)
  assert.equal(refreshed.tools[0]?.name, 'fetch_indicator')
  assert.ok(refreshed.toolsRefreshedAt !== null)

  // 4. 车道过滤：仅 chat 可见，section 不可见
  assert.equal((await listEnabledMcpServerRows('chat')).length, 1)
  assert.equal((await listEnabledMcpServerRows('section')).length, 0)

  // 5. 编辑时留空 authSecret 保留原密文；同时传 serverId 测试连接仍可复用密文
  const updated = await updateMcpServer(created.id, {
    revision: refreshed.revision,
    lanes: ['chat', 'section'],
    authSecret: '',
  })
  assert.equal(updated.revision, 2)
  assert.deepEqual(updated.lanes, ['chat', 'section'])
  assert.equal((await listEnabledMcpServerRows('section')).length, 1)

  const retestSaved = await testMcpServerConnection({
    serverId: created.id,
    transport: 'streamable_http',
    url: stubUrl,
    authKind: 'bearer',
    authSecret: '',
  })
  assert.equal(retestSaved.ok, true)

  // 6. 乐观锁冲突返回 409
  await assert.rejects(
    () => updateMcpServer(created.id, { revision: 1, name: '旧版本覆盖' }),
    (err: unknown) => err instanceof HttpError && err.status === 409,
  )

  // 7. 删除
  await deleteMcpServer(created.id)
  assert.equal((await listMcpServers()).length, 0)
})
