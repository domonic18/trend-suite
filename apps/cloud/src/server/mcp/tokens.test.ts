import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { SessionUser } from '@trend-suite/contracts'
import { createAccount } from '@/server/accounts/service'
import { db, query, queryOne } from '@/server/lib/db'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { authenticateApiToken, createApiToken, listApiTokens, revokeApiToken } from './tokens'

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

let adminUser: SessionUser
let tempUser: SessionUser

before(async () => {
  if (!url) return
  await resetTestDatabase()
  const admin = await createAccount({ username: 'tok_admin', password: 'Passw0rd!x', role: 'admin' })
  const temp = await createAccount({ username: 'tok_temp', password: 'Passw0rd!x', role: 'producer' })
  adminUser = { id: admin.id, username: admin.username, displayName: admin.displayName, role: admin.role, courseAccess: admin.courseAccess }
  tempUser = { id: temp.id, username: temp.username, displayName: temp.displayName, role: temp.role, courseAccess: temp.courseAccess }
})

after(async () => {
  if (url) await db().end()
})

test('令牌仅存哈希、创建时一次性返回明文、支持鉴权与吊销', { skip }, async () => {
  const created = await createApiToken(adminUser, {
    name: '本机 Claude Code',
    description: '只读查课',
    scope: 'read',
    expiresInDays: 30,
  })

  assert.ok(created.rawToken.startsWith('tsk_'))
  assert.equal(created.token.scope, 'read')
  assert.equal(created.token.active, true)
  assert.ok(created.token.expiresAt !== null)

  // 数据库仅存哈希，不存明文
  const row = await queryOne<{ token_hash: string; prefix: string }>(
    `SELECT token_hash, prefix FROM api_tokens WHERE id = $1`,
    [created.token.id],
  )
  assert.ok(row)
  assert.notEqual(row.token_hash, created.rawToken)
  assert.equal(row.prefix, created.rawToken.slice(0, 12))

  // 列表永不返回明文或哈希
  const listed = await listApiTokens()
  const listedOne = listed.find((item) => item.id === created.token.id)
  assert.ok(listedOne)
  assert.equal('rawToken' in listedOne, false)
  assert.equal('tokenHash' in listedOne, false)

  // 鉴权成功
  const auth = await authenticateApiToken(created.rawToken)
  assert.ok(auth)
  assert.equal(auth.tokenId, created.token.id)
  assert.equal(auth.scope, 'read')
  assert.equal(auth.user.id, adminUser.id)
  assert.equal(auth.user.role, 'admin')

  // 错误令牌被拒
  assert.equal(await authenticateApiToken('tsk_invalid_token_123456'), null)
  assert.equal(await authenticateApiToken('not_a_tsk_token'), null)

  // 吊销后立刻失效
  await revokeApiToken(created.token.id)
  assert.equal(await authenticateApiToken(created.rawToken), null)
})

test('已过期或所属账号实时降级/禁用时令牌立刻失效', { skip }, async () => {
  const expired = await createApiToken(adminUser, {
    name: '即将过期令牌',
    scope: 'read_write',
    expiresInDays: 1,
  })
  await query(`UPDATE api_tokens SET expires_at = now() - interval '1 minute' WHERE id = $1`, [
    expired.token.id,
  ])
  assert.equal(await authenticateApiToken(expired.rawToken), null)

  const tempTok = await createApiToken(tempUser, {
    name: '降级测试令牌',
    scope: 'read',
  })
  assert.ok(await authenticateApiToken(tempTok.rawToken))

  // 账号降级为 student（无工作台权限）→ 令牌实时失效
  await query(`UPDATE users SET role = 'student' WHERE id = $1`, [tempUser.id])
  assert.equal(await authenticateApiToken(tempTok.rawToken), null)

  // 恢复角色但禁用账号 → 仍失效
  await query(`UPDATE users SET role = 'producer', status = 'disabled' WHERE id = $1`, [tempUser.id])
  assert.equal(await authenticateApiToken(tempTok.rawToken), null)
})
