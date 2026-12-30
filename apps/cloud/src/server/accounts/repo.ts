import 'server-only'
import type { PoolClient } from 'pg'
import { query, queryOne } from '@/server/lib/db'

export type UserRow = {
  id: string
  username: string
  password_hash: string
  display_name: string | null
  phone: string | null
  role: string
  status: string
  course_access: boolean
  created_at: Date
}

/** 会话令牌行：Web 会话（kind=web）与设备 access / refresh 令牌同表，kind 区分。 */
export type SessionRow = {
  id: string
  user_id: string
  token_hash: string
  kind: string
  device_id: string | null
  expires_at: Date
  revoked_at: Date | null
}

export type DeviceRow = {
  id: string
  user_id: string
  label: string | null
  status: string
  last_seen: Date | null
}

const USER_COLUMNS = 'id, username, password_hash, display_name, phone, role, status, course_access, created_at'

export function findUserByUsername(username: string): Promise<UserRow | null> {
  return queryOne<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE username = $1`, [username])
}

export function findUserById(id: string): Promise<UserRow | null> {
  return queryOne<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id])
}

export function listUsers(): Promise<UserRow[]> {
  return query<UserRow>(`SELECT ${USER_COLUMNS} FROM users ORDER BY created_at DESC`)
}

export async function insertUser(input: {
  id: string
  username: string
  passwordHash: string
  displayName: string | null
  phone: string | null
  role: string
}): Promise<UserRow> {
  const row = await queryOne<UserRow>(
    `INSERT INTO users (id, username, password_hash, display_name, phone, role)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${USER_COLUMNS}`,
    [input.id, input.username, input.passwordHash, input.displayName, input.phone, input.role],
  )
  if (!row) throw new Error('用户写入失败')
  return row
}

/**
 * 写会话令牌行：不带 kind / deviceId 即 Web 会话（库默认 kind=web、device_id 为空）；
 * 设备 access / refresh 令牌带 kind 与所属设备。
 */
export async function insertSession(input: {
  id: string
  userId: string
  tokenHash: string
  expiresAt: Date
  kind?: 'access' | 'refresh'
  deviceId?: string
}): Promise<void> {
  if (input.kind === undefined) {
    await query(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [input.id, input.userId, input.tokenHash, input.expiresAt],
    )
    return
  }
  await query(
    `INSERT INTO sessions (id, user_id, token_hash, kind, device_id, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [input.id, input.userId, input.tokenHash, input.kind, input.deviceId ?? null, input.expiresAt],
  )
}

export function findSessionByTokenHash(tokenHash: string): Promise<SessionRow | null> {
  return queryOne<SessionRow>(
    'SELECT id, user_id, token_hash, kind, device_id, expires_at, revoked_at FROM sessions WHERE token_hash = $1',
    [tokenHash],
  )
}

export async function revokeSessionByTokenHash(tokenHash: string): Promise<void> {
  await query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [
    tokenHash,
  ])
}

/** 吊销某设备的全部令牌（access / refresh；Web 会话不受影响）。 */
export async function revokeDeviceSessions(deviceId: string): Promise<void> {
  await query(
    "UPDATE sessions SET revoked_at = now() WHERE device_id = $1 AND revoked_at IS NULL AND kind IN ('access', 'refresh')",
    [deviceId],
  )
}

// ---------------------------------------------------------------- 设备（学员端客户端的登录绑定）

export async function insertDevice(input: {
  id: string
  userId: string
  label: string | null
}): Promise<void> {
  await query('INSERT INTO devices (id, user_id, label) VALUES ($1, $2, $3)', [
    input.id,
    input.userId,
    input.label,
  ])
}

export function findDeviceById(id: string): Promise<DeviceRow | null> {
  return queryOne<DeviceRow>(
    'SELECT id, user_id, label, status, last_seen FROM devices WHERE id = $1',
    [id],
  )
}

export async function touchDevice(id: string): Promise<void> {
  await query('UPDATE devices SET last_seen = now() WHERE id = $1', [id])
}

export async function revokeDeviceById(id: string): Promise<void> {
  await query("UPDATE devices SET status = 'revoked' WHERE id = $1", [id])
}

// ---------------------------------------------------------------- 运营账号管理（事务内）

/** 锁定目标账号行：编辑/重置口令/禁用都在事务内复验角色与管理员数量。 */
export async function lockUserForUpdate(client: PoolClient, id: string): Promise<UserRow | null> {
  const result = await client.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM users WHERE id = $1 FOR UPDATE`,
    [id],
  )
  return result.rows[0] ?? null
}

export async function updateUser(
  client: PoolClient,
  id: string,
  patch: {
    displayName?: string | null
    phone?: string | null
    role?: string
    status?: string
    courseAccess?: boolean
  },
): Promise<UserRow | null> {
  const sets: string[] = []
  const values: unknown[] = [id]
  if (patch.displayName !== undefined) {
    values.push(patch.displayName)
    sets.push(`display_name = $${values.length}`)
  }
  if (patch.phone !== undefined) {
    values.push(patch.phone)
    sets.push(`phone = $${values.length}`)
  }
  if (patch.role !== undefined) {
    values.push(patch.role)
    sets.push(`role = $${values.length}`)
  }
  if (patch.status !== undefined) {
    values.push(patch.status)
    sets.push(`status = $${values.length}`)
  }
  if (patch.courseAccess !== undefined) {
    values.push(patch.courseAccess)
    sets.push(`course_access = $${values.length}`)
  }
  if (sets.length === 0) return lockUserForUpdate(client, id)
  const result = await client.query<UserRow>(
    `UPDATE users SET ${sets.join(', ')} WHERE id = $1 RETURNING ${USER_COLUMNS}`,
    values,
  )
  return result.rows[0] ?? null
}

export async function updatePasswordHash(
  client: PoolClient,
  id: string,
  passwordHash: string,
): Promise<void> {
  await client.query('UPDATE users SET password_hash = $2 WHERE id = $1', [id, passwordHash])
}

export async function countActiveAdmins(client: PoolClient): Promise<number> {
  const result = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND status = 'active'`,
  )
  return result.rows[0]?.n ?? 0
}

/** 吊销该账号全部会话（web 会话与设备 access/refresh 令牌一起失效）。 */
export async function revokeAllSessionsOfUser(client: PoolClient, userId: string): Promise<void> {
  await client.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [
    userId,
  ])
}
