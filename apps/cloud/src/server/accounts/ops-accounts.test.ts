import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { AccountView, SessionUser } from '@trend-suite/contracts'
import { db, query, queryOne } from '@/server/lib/db'
import { HttpError } from '@/server/lib/http'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import {
  createAccount,
  resetAccountPassword,
  resolveSession,
  startSession,
  updateAccount,
} from './service'
import { getAccountQuota, grantQuota, quotaOverview } from '@/server/student/quota-admin'

/**
 * 运营账号管理与额度发放（运营台需求 A1–A4）：
 * 编辑显示名/角色/状态、operator 防提权、最后管理员保护、禁用吊销会话、
 * 重置密码、额度发放幂等与余额口径、账号列表用量汇总。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

function asActor(account: AccountView): SessionUser {
  return {
    id: account.id,
    username: account.username,
    role: account.role,
    displayName: account.displayName,
    courseAccess: account.courseAccess,
  }
}

function isHttpError(code: string, status: number) {
  return (err: unknown) => err instanceof HttpError && err.code === code && err.status === status
}

function isForbidden(err: unknown): boolean {
  return err instanceof HttpError && err.status === 403
}

type Seeded = {
  admin: SessionUser
  operator: SessionUser
  operator2: SessionUser
  producer: SessionUser
  student: SessionUser
  accountIds: Record<string, string>
}

async function seedAccounts(): Promise<Seeded> {
  const admin = await createAccount({
    username: 'oa_admin',
    password: 'Passw0rd!admin',
    role: 'admin',
    displayName: '管理员',
  })
  const operator = await createAccount({
    username: 'oa_operator',
    password: 'Passw0rd!ops',
    role: 'operator',
    displayName: '运营一号',
  })
  const operator2 = await createAccount({
    username: 'oa_operator2',
    password: 'Passw0rd!ops2',
    role: 'operator',
    displayName: '运营二号',
  })
  const producer = await createAccount({
    username: 'oa_producer',
    password: 'Passw0rd!tea',
    role: 'producer',
    displayName: '周老师',
  })
  const student = await createAccount({
    username: 'oa_student',
    password: 'Passw0rd!stu',
    role: 'student',
    displayName: '学员小明',
  })
  return {
    admin: asActor(admin),
    operator: asActor(operator),
    operator2: asActor(operator2),
    producer: asActor(producer),
    student: asActor(student),
    accountIds: {
      admin: admin.id,
      operator: operator.id,
      operator2: operator2.id,
      producer: producer.id,
      student: student.id,
    },
  }
}

after(async () => {
  if (url) await db().end()
})

test('编辑账号：显示名/角色可改；operator 不能管理 operator/admin 也不能授予特权角色；不能改自己角色或禁用自己', { skip }, async () => {
  await resetTestDatabase()
  const { admin, operator, accountIds } = await seedAccounts()

  // 管理员改显示名（含清空为 null）
  const renamed = await updateAccount(admin, accountIds.producer!, { displayName: '周老师（新）' })
  assert.equal(renamed.displayName, '周老师（新）')
  const cleared = await updateAccount(admin, accountIds.producer!, { displayName: null })
  assert.equal(cleared.displayName, null)

  // 角色变更：admin 可改任意角色
  const promoted = await updateAccount(admin, accountIds.student!, { role: 'producer' })
  assert.equal(promoted.role, 'producer')
  await updateAccount(admin, accountIds.student!, { role: 'student' })

  // operator 可管理 producer / student
  const opEdited = await updateAccount(operator, accountIds.producer!, { displayName: '改名成功' })
  assert.equal(opEdited.displayName, '改名成功')

  // operator 不能改 operator / admin，也不能把谁升成 operator / admin
  await assert.rejects(
    () => updateAccount(operator, accountIds.admin!, { displayName: 'x' }),
    isForbidden,
  )
  await assert.rejects(
    () => updateAccount(operator, accountIds.operator2!, { status: 'disabled' }),
    isForbidden,
  )
  await assert.rejects(
    () => updateAccount(operator, accountIds.producer!, { role: 'operator' }),
    isForbidden,
  )
  await assert.rejects(
    () => updateAccount(operator, accountIds.producer!, { role: 'admin' }),
    isForbidden,
  )

  // 不能改自己的角色、不能禁用自己（operator 连自己的账号都属受保护角色，先被 403 挡）
  await assert.rejects(
    () => updateAccount(admin, accountIds.admin!, { role: 'operator' }),
    isHttpError('conflict', 409),
  )
  await assert.rejects(
    () => updateAccount(admin, accountIds.admin!, { status: 'disabled' }),
    isHttpError('conflict', 409),
  )
  await assert.rejects(
    () => updateAccount(operator, accountIds.operator!, { status: 'disabled' }),
    isForbidden,
  )

  // 目标不存在
  await assert.rejects(
    () => updateAccount(admin, 'usr_0000000000000000', { displayName: 'x' }),
    isHttpError('not_found', 404),
  )
})

test('禁用/启用：禁用吊销全部会话且重新启用后旧令牌不复活；最后一个启用的管理员不可降级', { skip }, async () => {
  await resetTestDatabase()
  const { admin, accountIds } = await seedAccounts()

  const login = await startSession('oa_producer', 'Passw0rd!tea')
  assert.ok(login)
  assert.ok(await resolveSession(login.token))

  // 禁用 → 会话立即失效、不能再登录
  const disabled = await updateAccount(admin, accountIds.producer!, { status: 'disabled' })
  assert.equal(disabled.status, 'disabled')
  assert.equal(await resolveSession(login.token), null)
  await assert.rejects(
    () => startSession('oa_producer', 'Passw0rd!tea'),
    isHttpError('account_disabled', 403),
  )

  // 重新启用 → 旧令牌不复活（吊销在库里已落），需重新登录
  await updateAccount(admin, accountIds.producer!, { status: 'active' })
  assert.equal(await resolveSession(login.token), null)
  const relogin = await startSession('oa_producer', 'Passw0rd!tea')
  assert.ok(relogin)
  assert.ok(await resolveSession(relogin.token))

  // 禁用非管理员不受数量限制；多个管理员时降级其中一个可以
  const admin2 = await createAccount({
    username: 'oa_admin2',
    password: 'Passw0rd!admin2',
    role: 'admin',
  })
  const demoted = await updateAccount(admin, admin2.id, { role: 'operator' })
  assert.equal(demoted.role, 'operator')

  // 最后一个启用的管理员：以已禁用管理员身份直接调 service（绕过登录的纵深防御）
  const admin3 = await createAccount({
    username: 'oa_admin3',
    password: 'Passw0rd!admin3',
    role: 'admin',
  })
  await query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [admin3.id])
  await assert.rejects(
    () => updateAccount(asActor(admin3), accountIds.admin!, { role: 'operator' }),
    isHttpError('conflict', 409),
  )
  await assert.rejects(
    () => updateAccount(asActor(admin3), accountIds.admin!, { status: 'disabled' }),
    isHttpError('conflict', 409),
  )
})

test('重置密码：旧口令失效新口令生效，旧会话全部吊销；operator 不能重置 operator/admin 的口令', { skip }, async () => {
  await resetTestDatabase()
  const { admin, operator, accountIds } = await seedAccounts()

  const login = await startSession('oa_producer', 'Passw0rd!tea')
  assert.ok(login)
  assert.ok(await resolveSession(login.token))

  await resetAccountPassword(admin, accountIds.producer!, 'NewPassw0rd!tea')
  assert.equal(await startSession('oa_producer', 'Passw0rd!tea'), null)
  assert.equal(await resolveSession(login.token), null)
  const fresh = await startSession('oa_producer', 'NewPassw0rd!tea')
  assert.ok(fresh)
  assert.ok(await resolveSession(fresh.token))

  // operator 可重置 producer，不可重置 operator/admin
  await resetAccountPassword(operator, accountIds.producer!, 'ThirdPassw0rd!tea')
  assert.ok(await startSession('oa_producer', 'ThirdPassw0rd!tea'))
  await assert.rejects(
    () => resetAccountPassword(operator, accountIds.operator2!, 'Whatever!12345'),
    isForbidden,
  )
  await assert.rejects(
    () => resetAccountPassword(operator, accountIds.admin!, 'Whatever!12345'),
    isForbidden,
  )
  await assert.rejects(
    () => resetAccountPassword(admin, 'usr_0000000000000000', 'Whatever!12345'),
    isHttpError('not_found', 404),
  )
})

test('额度发放：写入 ops_grant 流水与余额口径，同幂等键重放不重复加额，admin 可发放、producer / operator 被拒', { skip }, async () => {
  await resetTestDatabase()
  const { admin, operator, accountIds } = await seedAccounts()

  // 已有一次消耗：余额 = 发放 - 消耗
  await query(
    `INSERT INTO quota_ledger (id, user_id, delta, reason, summary)
     VALUES ('led_00000000000000000000000000000001', $1, -3, 'student_qa', '问答扣费')`,
    [accountIds.student],
  )

  const first = await grantQuota(admin, accountIds.student!, {
    delta: 50,
    note: '首映礼补发',
    idempotencyKey: 'grant-key-1',
  })
  assert.equal(first.entry.delta, 50)
  assert.equal(first.entry.reason, 'ops_grant')
  assert.equal(first.entry.summary, '首映礼补发')
  assert.match(first.entry.id, /^led_[0-9a-f]{32}$/)
  assert.equal(first.balance, 47)

  // 同幂等键重放：返回既有流水，不重复加额
  const replay = await grantQuota(admin, accountIds.student!, {
    delta: 50,
    note: '首映礼补发',
    idempotencyKey: 'grant-key-1',
  })
  assert.equal(replay.entry.id, first.entry.id)
  assert.equal(replay.balance, 47)
  const rows = await queryOne<{ n: number }>(
    `SELECT count(*)::int AS n FROM quota_ledger WHERE user_id = $1 AND reason = 'ops_grant'`,
    [accountIds.student],
  )
  assert.equal(rows?.n, 1)

  // 无备注发放走默认摘要
  const second = await grantQuota(admin, accountIds.student!, {
    delta: 3,
    idempotencyKey: 'grant-key-2',
  })
  assert.equal(second.balance, 50)
  assert.equal(second.entry.summary, '运营发放额度')

  // 流水摘要落 ref_id（发放人）
  const refRow = await queryOne<{ ref_id: string | null }>(
    `SELECT ref_id FROM quota_ledger WHERE id = $1`,
    [first.entry.id],
  )
  assert.equal(refRow?.ref_id, admin.id)

  // 单账号额度详情：余额 / 累计消耗 / 最近流水（最新在前）
  const detail = await getAccountQuota(accountIds.student!)
  assert.equal(detail.userId, accountIds.student)
  assert.equal(detail.balance, 50)
  assert.equal(detail.consumed, 3)
  assert.equal(detail.ledger.length, 3)
  assert.equal(detail.ledger[0]?.id, second.entry.id)
  assert.equal(detail.ledger[2]?.reason, 'student_qa')
  await assert.rejects(
    () => getAccountQuota('usr_0000000000000000'),
    isHttpError('not_found', 404),
  )

  // 管理员账号也可发放（内部用学员端验证）；producer / operator 仍不可
  const toAdmin = await grantQuota(admin, admin.id, { delta: 10, idempotencyKey: 'grant-key-3' })
  assert.equal(toAdmin.balance, 10)
  await assert.rejects(
    () => grantQuota(admin, accountIds.producer!, { delta: 10, idempotencyKey: 'grant-key-5' }),
    isHttpError('conflict', 409),
  )
  await assert.rejects(
    () => grantQuota(admin, operator.id, { delta: 10, idempotencyKey: 'grant-key-6' }),
    isHttpError('conflict', 409),
  )
  await assert.rejects(
    () => grantQuota(admin, 'usr_0000000000000000', { delta: 10, idempotencyKey: 'grant-key-4' }),
    isHttpError('not_found', 404),
  )

  // 列表汇总：一条查询给出全部账号的余额与累计消耗
  const overview = await quotaOverview()
  assert.deepEqual(overview.get(accountIds.student!), { balance: 50, consumed: 3 })
  assert.deepEqual(overview.get(admin.id), { balance: 10, consumed: 0 })
  assert.equal(overview.get(accountIds.producer!), undefined)
})

test('手机号：创建带入并回落视图；重复手机号 409；编辑可改/清空；列表返回 phone', { skip }, async () => {
  await resetTestDatabase()
  const { admin, operator } = await seedAccounts()

  const student = await createAccount({
    username: 'oa_phone',
    password: 'Passw0rd!ph1',
    role: 'student',
    displayName: '手机学员',
    phone: '13800138000',
  })
  assert.equal(student.phone, '13800138000')

  // 高权限角色也可带手机号，视图回落
  const producer = await createAccount({
    username: 'oa_phone_t',
    password: 'Passw0rd!ph2',
    role: 'producer',
    phone: '13900139000',
  })
  assert.equal(producer.phone, '13900139000')

  // 重复手机号（与用户名无关）→ 409 conflict，不落第二个账号
  await assert.rejects(
    () =>
      createAccount({
        username: 'oa_phone2',
        password: 'Passw0rd!ph3',
        role: 'student',
        phone: '13800138000',
      }),
    isHttpError('conflict', 409),
  )
  // 不会误报成用户名冲突
  try {
    await createAccount({
      username: 'oa_phone2',
      password: 'Passw0rd!ph3',
      role: 'student',
      phone: '13800138000',
    })
    assert.fail('应抛冲突')
  } catch (err) {
    assert.ok(err instanceof HttpError && err.message.includes('手机号'))
  }

  // 编辑手机号：改为新号；撞他人手机号被拒；清空为 null
  const changed = await updateAccount(admin, student.id, { phone: '13700137000' })
  assert.equal(changed.phone, '13700137000')
  await assert.rejects(
    () => updateAccount(admin, student.id, { phone: '13900139000' }),
    isHttpError('conflict', 409),
  )
  const cleared = await updateAccount(admin, student.id, { phone: null })
  assert.equal(cleared.phone, null)

  // 多个 null 手机号不触发唯一索引
  const noPhoneA = await createAccount({
    username: 'oa_nophone_a',
    password: 'Passw0rd!np1',
    role: 'student',
  })
  const noPhoneB = await createAccount({
    username: 'oa_nophone_b',
    password: 'Passw0rd!np2',
    role: 'student',
  })
  assert.equal(noPhoneA.phone, null)
  assert.equal(noPhoneB.phone, null)
  const sameNullByUpdate = await updateAccount(admin, noPhoneA.id, { phone: null })
  assert.equal(sameNullByUpdate.phone, null)

  // 列表视图（列表行继承 accountView）返回 phone
  const { listAccounts } = await import('./service')
  const listed = await listAccounts()
  assert.equal(listed.find((a) => a.id === producer.id)?.phone, '13900139000')
  assert.equal(listed.find((a) => a.id === student.id)?.phone, null)

  // operator 同样可管理学员手机号（非特权角色）
  const opSet = await updateAccount(operator, student.id, { phone: '13600136000' })
  assert.equal(opSet.phone, '13600136000')
})

test('学员课程权限：默认未开通；开通/取消开通不吊销登录态；非学员不可设；停用后登录 403', { skip }, async () => {
  await resetTestDatabase()
  const { admin, operator, accountIds } = await seedAccounts()

  // 运营建号 / 自助注册的学员都默认未开通；带 deviceLabel 登录拿 grant
  const login = await startSession('oa_student', 'Passw0rd!stu', '学员机')
  assert.ok(login)
  assert.equal(login.user.courseAccess, false)
  assert.ok(login.grant)

  // 开通：立即生效、不吊销已有会话（web 与设备 grant 都还有效）
  const granted = await updateAccount(operator, accountIds.student!, { courseAccess: true })
  assert.equal(granted.courseAccess, true)
  assert.equal((await resolveSession(login.token))?.courseAccess, true)
  assert.ok(await resolveSession(login.grant.accessToken))

  // 取消开通：立即生效、仍不吊销会话
  const revoked = await updateAccount(admin, accountIds.student!, { courseAccess: false })
  assert.equal(revoked.courseAccess, false)
  assert.equal((await resolveSession(login.token))?.courseAccess, false)
  assert.ok(await resolveSession(login.grant.accessToken))

  // 课程权限只适用于学员账号
  await assert.rejects(
    () => updateAccount(admin, accountIds.producer!, { courseAccess: false }),
    isHttpError('conflict', 409),
  )

  // 停用：保留课程权限状态，吊销全部会话；口令正确登录 → 403 account_disabled
  await updateAccount(admin, accountIds.student!, { courseAccess: true })
  const disabled = await updateAccount(admin, accountIds.student!, { status: 'disabled' })
  assert.equal(disabled.courseAccess, true)
  assert.equal(await resolveSession(login.token), null)
  await assert.rejects(
    () => startSession('oa_student', 'Passw0rd!stu'),
    isHttpError('account_disabled', 403),
  )
  // 重新启用：课程权限保留，需重新登录
  const enabled = await updateAccount(admin, accountIds.student!, { status: 'active' })
  assert.equal(enabled.courseAccess, true)
  const relogin = await startSession('oa_student', 'Passw0rd!stu')
  assert.equal(relogin?.user.courseAccess, true)
})
