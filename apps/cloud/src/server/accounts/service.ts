import 'server-only'
import type {
  AccountView,
  LoginResponse,
  SessionUser,
  UpdateAccountRequest,
  UserRole,
  UserStatus,
} from '@trend-suite/contracts'
import { accountDisabled, conflict, forbidden, notFound } from '@/server/lib/http'
import { withTransaction } from '@/server/lib/db'
import { generateToken, hashPassword, hashToken, verifyPassword } from '@/server/lib/crypto'
import { newId } from '@/server/lib/ids'
import { createGrant } from './grant'
import * as repo from './repo'

/** Web 会话有效期：工作台是长任务场景，12 小时够一轮验收。 */
const SESSION_TTL_MS = 12 * 60 * 60 * 1000

/** 是否可学习课程：学员看课程权限开通态；非学员角色不受门禁（恒 true）。 */
function courseAccessOf(row: Pick<repo.UserRow, 'role' | 'course_access'>): boolean {
  return row.role !== 'student' || row.course_access
}

function toAccountView(row: repo.UserRow): AccountView {
  return {
    id: row.id,
    username: row.username,
    role: row.role as UserRole,
    status: row.status as UserStatus,
    displayName: row.display_name,
    phone: row.phone,
    courseAccess: courseAccessOf(row),
    createdAt: row.created_at.toISOString(),
  }
}

function toSessionUser(row: repo.UserRow): SessionUser {
  return {
    id: row.id,
    username: row.username,
    role: row.role as UserRole,
    displayName: row.display_name,
    courseAccess: courseAccessOf(row),
  }
}

export async function createAccount(input: {
  username: string
  password: string
  role: UserRole
  displayName?: string | undefined
  phone?: string | undefined
}): Promise<AccountView> {
  const existing = await repo.findUserByUsername(input.username)
  if (existing) throw conflict('该用户名已被占用')

  const passwordHash = await hashPassword(input.password)
  try {
    const row = await repo.insertUser({
      id: newId('user'),
      username: input.username,
      passwordHash,
      displayName: input.displayName ?? null,
      phone: normalizePhone(input.phone),
      role: input.role,
    })
    return toAccountView(row)
  } catch (err) {
    // 并发建同名账号 / 同手机号：唯一索引兜底，报冲突而不是 500
    const constraint = uniqueViolationConstraint(err)
    if (constraint !== null) {
      throw conflict(constraint === 'users_phone_key' ? '该手机号已被占用' : '该用户名已被占用')
    }
    throw err
  }
}

export function listAccounts(): Promise<AccountView[]> {
  return repo.listUsers().then((rows) => rows.map(toAccountView))
}

/**
 * 账号口令登录：签发 Web 会话；带 deviceLabel 时同时签发设备 grant（学员端客户端用）。
 * 账号不存在或口令错误返回 null（调用方按 invalid_credentials 处理）；
 * 口令正确但账号已停用 → 403 account_disabled。
 */
export async function startSession(
  username: string,
  password: string,
  deviceLabel?: string,
): Promise<LoginResponse | null> {
  const row = await repo.findUserByUsername(username)
  if (!row) return null
  const ok = await verifyPassword(password, row.password_hash)
  if (!ok) return null
  if (row.status !== 'active') throw accountDisabled()

  const token = generateToken()
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS)
  await repo.insertSession({
    id: newId('session'),
    userId: row.id,
    tokenHash: hashToken(token),
    expiresAt,
  })
  const session: LoginResponse = {
    token,
    expiresAt: expiresAt.toISOString(),
    user: toSessionUser(row),
  }
  if (deviceLabel === undefined) return session
  return { ...session, grant: await createGrant(row.id, deviceLabel) }
}

/** 学员自助注册：新建 student 账号（默认未开通课程权限）并即登录。 */
export async function registerStudent(input: {
  username: string
  password: string
  deviceLabel?: string | undefined
}): Promise<LoginResponse> {
  await createAccount({ username: input.username, password: input.password, role: 'student' })
  const session = await startSession(input.username, input.password, input.deviceLabel)
  if (session === null) throw new Error('注册后登录失败')
  return session
}

export async function resolveSession(token: string): Promise<SessionUser | null> {
  const session = await repo.findSessionByTokenHash(hashToken(token))
  if (!session || session.revoked_at) return null
  if (session.expires_at.getTime() <= Date.now()) return null
  const user = await repo.findUserById(session.user_id)
  if (!user || user.status !== 'active') return null
  return toSessionUser(user)
}

export async function endSession(token: string): Promise<void> {
  await repo.revokeSessionByTokenHash(hashToken(token))
}

function isPrivilegedRole(role: string): boolean {
  return role === 'operator' || role === 'admin'
}

/**
 * 编辑账号（显示名 / 角色 / 启用状态；运营台需求 A2）。
 * - operator 只能管理 producer / student，且不能授予 operator / admin（同建号防提权口径）；
 * - 任何人不能改自己的角色或禁用自己；
 * - 最后一个启用的管理员不可降级或禁用；
 * - 置禁用同事务吊销该账号全部会话（重新启用后旧令牌不复活）。
 */
export async function updateAccount(
  actor: SessionUser,
  id: string,
  input: UpdateAccountRequest,
): Promise<AccountView> {
  return withTransaction(async (client) => {
    const target = await repo.lockUserForUpdate(client, id)
    if (!target) throw notFound('账号不存在')

    const nextRole = input.role ?? target.role
    const nextStatus = input.status ?? target.status
    if (actor.role === 'operator') {
      if (isPrivilegedRole(target.role)) throw forbidden('运营无权修改该角色的账号')
      if (isPrivilegedRole(nextRole)) throw forbidden('运营无权授予该角色')
    }
    if (actor.id === id) {
      if (input.role !== undefined && input.role !== target.role) {
        throw conflict('不能修改自己的角色')
      }
      if (nextStatus === 'disabled') throw conflict('不能禁用当前登录的账号')
    }
    if (target.role === 'admin' && target.status === 'active') {
      const losesAdmin = nextRole !== 'admin' || nextStatus !== 'active'
      if (losesAdmin && (await repo.countActiveAdmins(client)) <= 1) {
        throw conflict('至少保留一个启用的管理员账号')
      }
    }
    if (input.courseAccess !== undefined && nextRole !== 'student') {
      throw conflict('课程权限只适用于学员账号')
    }

    const patch: {
      displayName?: string | null
      phone?: string | null
      role?: string
      status?: string
      courseAccess?: boolean
    } = {}
    if (input.displayName !== undefined) patch.displayName = input.displayName
    if (input.phone !== undefined) patch.phone = normalizePhone(input.phone)
    if (input.role !== undefined) patch.role = input.role
    if (input.status !== undefined) patch.status = input.status
    if (input.courseAccess !== undefined) patch.courseAccess = input.courseAccess
    let updated: repo.UserRow | null
    try {
      updated = await repo.updateUser(client, id, patch)
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'users_phone_key') {
        throw conflict('该手机号已被占用')
      }
      throw err
    }
    if (!updated) throw notFound('账号不存在')
    if (nextStatus === 'disabled' && target.status !== 'disabled') {
      await repo.revokeAllSessionsOfUser(client, id)
    }
    return toAccountView(updated)
  })
}

/** 重置账号口令并吊销该账号全部会话（运营台需求 A2）。 */
export async function resetAccountPassword(
  actor: SessionUser,
  id: string,
  password: string,
): Promise<void> {
  const passwordHash = await hashPassword(password)
  await withTransaction(async (client) => {
    const target = await repo.lockUserForUpdate(client, id)
    if (!target) throw notFound('账号不存在')
    if (actor.role === 'operator' && isPrivilegedRole(target.role)) {
      throw forbidden('运营无权重置该角色的账号口令')
    }
    await repo.updatePasswordHash(client, id, passwordHash)
    await repo.revokeAllSessionsOfUser(client, id)
  })
}

/** 手机号归一：契约已校验格式，这里把空白 / 空串归一为 null（避免撞唯一索引）。 */
function normalizePhone(phone: string | null | undefined): string | null {
  if (phone === undefined || phone === null) return null
  const trimmed = phone.trim()
  return trimmed === '' ? null : trimmed
}

/** 唯一约束冲突返回约束名（未知返回空串），非 23505 返回 null。 */
function uniqueViolationConstraint(err: unknown): string | null {
  if (typeof err !== 'object' || err === null || !('code' in err)) return null
  const e = err as { code?: unknown; constraint?: unknown }
  if (e.code !== '23505') return null
  return typeof e.constraint === 'string' ? e.constraint : ''
}
