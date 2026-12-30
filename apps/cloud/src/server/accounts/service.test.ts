import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError } from '@/server/lib/http'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import {
  createAccount,
  endSession,
  registerStudent,
  resolveSession,
  startSession,
  updateAccount,
} from './service'

const url = testDatabaseUrl()
// 测试库接管连接串：db 池在首次查询时才读 env，这里赋值仍然来得及
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

before(async () => {
  if (url) await resetTestDatabase()
})

test('建号后可用口令登录，会话可解析、可撤销', { skip }, async () => {
  const account = await createAccount({
    username: 'laoshi',
    password: 'correct-horse',
    role: 'producer',
  })
  assert.equal(account.role, 'producer')
  assert.equal(account.status, 'active')

  const session = await startSession('laoshi', 'correct-horse')
  assert.ok(session)

  const user = await resolveSession(session.token)
  assert.equal(user?.username, 'laoshi')
  assert.equal(user?.role, 'producer')

  await endSession(session.token)
  assert.equal(await resolveSession(session.token), null)
})

test('错误口令与不存在的账号都登录失败', { skip }, async () => {
  assert.equal(await startSession('laoshi', 'wrong-password'), null)
  assert.equal(await startSession('nobody', 'correct-horse'), null)
})

test('同名账号被拒，不产生第二行', { skip }, async () => {
  await assert.rejects(
    () => createAccount({ username: 'laoshi', password: 'another-password', role: 'producer' }),
    /用户名已被占用/,
  )
})

test('会话令牌只存哈希，库里没有明文', { skip }, async () => {
  const session = await startSession('laoshi', 'correct-horse')
  assert.ok(session)
  const { query } = await import('@/server/lib/db')
  const rows = await query<{ token_hash: string }>('SELECT token_hash FROM sessions')
  assert.ok(rows.length > 0)
  assert.equal(
    rows.some((r) => r.token_hash === session.token),
    false,
  )
})

test('自助注册：学员默认未开通课程权限；带 deviceLabel 同时签发设备 grant', { skip }, async () => {
  const session = await registerStudent({
    username: 'newbie',
    password: 'correct-horse',
    deviceLabel: '学员 Mac',
  })
  assert.equal(session.user.role, 'student')
  assert.equal(session.user.courseAccess, false)
  assert.ok(session.grant)
  assert.match(session.grant.deviceId, /^dev_/)

  const plain = await registerStudent({ username: 'newbie2', password: 'correct-horse' })
  assert.equal(plain.grant, undefined)
  await assert.rejects(
    () => registerStudent({ username: 'newbie', password: 'correct-horse' }),
    /用户名已被占用/,
  )
})

test('非学员角色不受课程权限门禁：courseAccess 恒 true', { skip }, async () => {
  const account = await createAccount({
    username: 'gate_producer',
    password: 'correct-horse',
    role: 'producer',
  })
  assert.equal(account.courseAccess, true)
  const session = await startSession('gate_producer', 'correct-horse')
  assert.equal(session?.user.courseAccess, true)
})

test('停用账号：口令正确返回 403 account_disabled，口令错误仍按 401 口径返回 null', { skip }, async () => {
  const admin = await createAccount({
    username: 'pause_admin',
    password: 'correct-horse',
    role: 'admin',
  })
  const student = await createAccount({
    username: 'paused_stu',
    password: 'correct-horse',
    role: 'student',
  })
  await updateAccount(
    {
      id: admin.id,
      username: admin.username,
      role: admin.role,
      displayName: admin.displayName,
      courseAccess: admin.courseAccess,
    },
    student.id,
    { status: 'disabled' },
  )
  assert.equal(await startSession('paused_stu', 'wrong-password'), null)
  await assert.rejects(
    () => startSession('paused_stu', 'correct-horse'),
    (err: unknown) =>
      err instanceof HttpError && err.status === 403 && err.code === 'account_disabled',
  )
})
