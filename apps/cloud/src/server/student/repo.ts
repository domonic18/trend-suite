import 'server-only'
import { query, queryOne } from '@/server/lib/db'

// ---------------------------------------------------------------- 设备

export type DeviceRow = {
  id: string
  user_id: string
  label: string | null
  status: string
  last_seen: Date | null
}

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

export async function revokeDevice(id: string): Promise<void> {
  await query("UPDATE devices SET status = 'revoked' WHERE id = $1", [id])
}

// ---------------------------------------------------------------- 设备码

export type DeviceCodeRow = {
  device_code: string
  user_code: string
  user_id: string | null
  status: string
  expires_at: Date
  last_poll_at: Date | null
}

export async function insertDeviceCode(input: {
  deviceCode: string
  userCode: string
  expiresAt: Date
}): Promise<void> {
  await query(
    'INSERT INTO device_codes (device_code, user_code, expires_at) VALUES ($1, $2, $3)',
    [input.deviceCode, input.userCode, input.expiresAt],
  )
}

export function findDeviceCode(deviceCode: string): Promise<DeviceCodeRow | null> {
  return queryOne<DeviceCodeRow>(
    'SELECT device_code, user_code, user_id, status, expires_at, last_poll_at FROM device_codes WHERE device_code = $1',
    [deviceCode],
  )
}

export function findDeviceCodeByUserCode(userCode: string): Promise<DeviceCodeRow | null> {
  return queryOne<DeviceCodeRow>(
    'SELECT device_code, user_code, user_id, status, expires_at, last_poll_at FROM device_codes WHERE user_code = $1',
    [userCode],
  )
}

export async function markDeviceCode(
  deviceCode: string,
  status: string,
  userId?: string,
): Promise<void> {
  await query('UPDATE device_codes SET status = $2, user_id = COALESCE($3, user_id) WHERE device_code = $1', [
    deviceCode,
    status,
    userId ?? null,
  ])
}

export async function touchDeviceCodePoll(deviceCode: string): Promise<void> {
  await query('UPDATE device_codes SET last_poll_at = now() WHERE device_code = $1', [deviceCode])
}

// ---------------------------------------------------------------- 设备令牌（复用 sessions 表，kind 区分）

export type DeviceSessionRow = {
  id: string
  user_id: string
  kind: string
  device_id: string | null
  expires_at: Date
  revoked_at: Date | null
}

export async function insertSession(input: {
  id: string
  userId: string
  tokenHash: string
  kind: 'access' | 'refresh'
  deviceId: string
  expiresAt: Date
}): Promise<void> {
  await query(
    `INSERT INTO sessions (id, user_id, token_hash, kind, device_id, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [input.id, input.userId, input.tokenHash, input.kind, input.deviceId, input.expiresAt],
  )
}

export function findSessionByTokenHash(tokenHash: string): Promise<DeviceSessionRow | null> {
  return queryOne<DeviceSessionRow>(
    'SELECT id, user_id, kind, device_id, expires_at, revoked_at FROM sessions WHERE token_hash = $1',
    [tokenHash],
  )
}

export async function revokeSessionByTokenHash(tokenHash: string): Promise<void> {
  await query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [
    tokenHash,
  ])
}

export async function revokeDeviceSessions(deviceId: string): Promise<void> {
  await query(
    "UPDATE sessions SET revoked_at = now() WHERE device_id = $1 AND revoked_at IS NULL AND kind IN ('access', 'refresh')",
    [deviceId],
  )
}

// ---------------------------------------------------------------- 额度账本

export type LedgerRow = {
  id: string
  user_id: string
  delta: number
  reason: string
  ref_id: string | null
  idempotency_key: string | null
  summary: string | null
  created_at: Date
}

export async function insertLedgerEntry(input: {
  id: string
  userId: string
  delta: number
  reason: string
  refId?: string | null
  idempotencyKey?: string | null
  summary?: string | null
}): Promise<void> {
  await query(
    `INSERT INTO quota_ledger (id, user_id, delta, reason, ref_id, idempotency_key, summary)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      input.id,
      input.userId,
      input.delta,
      input.reason,
      input.refId ?? null,
      input.idempotencyKey ?? null,
      input.summary ?? null,
    ],
  )
}

/** 幂等入账：同 (user_id, idempotency_key) 重复提交只留一行，返回既有行。 */
export async function insertLedgerEntryIfAbsent(input: {
  id: string
  userId: string
  delta: number
  reason: string
  refId?: string | null
  idempotencyKey: string
  summary?: string | null
}): Promise<LedgerRow> {
  await query(
    `INSERT INTO quota_ledger (id, user_id, delta, reason, ref_id, idempotency_key, summary)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
    [
      input.id,
      input.userId,
      input.delta,
      input.reason,
      input.refId ?? null,
      input.idempotencyKey,
      input.summary ?? null,
    ],
  )
  const row = await queryOne<LedgerRow>(
    `SELECT id, user_id, delta, reason, ref_id, idempotency_key, summary, created_at
       FROM quota_ledger WHERE user_id = $1 AND idempotency_key = $2`,
    [input.userId, input.idempotencyKey],
  )
  if (!row) throw new Error('额度流水写入失败')
  return row
}

export async function balanceOf(userId: string): Promise<number> {
  const row = await queryOne<{ total: string | null }>(
    'SELECT SUM(delta) AS total FROM quota_ledger WHERE user_id = $1',
    [userId],
  )
  return Number(row?.total ?? 0)
}

export function listLedger(userId: string, limit = 20): Promise<LedgerRow[]> {
  return query<LedgerRow>(
    `SELECT id, user_id, delta, reason, ref_id, idempotency_key, summary, created_at
     FROM quota_ledger WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
    [userId, limit],
  )
}

// ---------------------------------------------------------------- 学习进度

export async function upsertProgress(input: {
  userId: string
  courseId: string
  sectionId: string
  positionMs: number
  completed: boolean
}): Promise<{ position_ms: number; completed: boolean }> {
  const row = await queryOne<{ position_ms: number; completed: boolean }>(
    `INSERT INTO student_progress (user_id, course_id, section_id, position_ms, completed)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, course_id, section_id) DO UPDATE SET
       position_ms = GREATEST(student_progress.position_ms, EXCLUDED.position_ms),
       completed   = student_progress.completed OR EXCLUDED.completed,
       updated_at  = now()
     RETURNING position_ms, completed`,
    [input.userId, input.courseId, input.sectionId, input.positionMs, input.completed],
  )
  if (!row) throw new Error('进度写入失败')
  return row
}

export type ProgressAggRow = {
  course_id: string
  section_id: string
  completed: boolean
  position_ms: number
}

export function progressOf(userId: string, courseIds: string[]): Promise<ProgressAggRow[]> {
  if (courseIds.length === 0) return Promise.resolve([])
  return query<ProgressAggRow>(
    'SELECT course_id, section_id, completed, position_ms FROM student_progress WHERE user_id = $1 AND course_id = ANY($2::text[])',
    [userId, courseIds],
  )
}

// ---------------------------------------------------------------- 问答幂等

export type QaRequestRow = {
  id: string
  user_id: string
  idempotency_key: string
  question_hash: string
  section_id: string | null
  outcome: string
  charged: number
  response: unknown
}

export function findQaRequest(userId: string, idempotencyKey: string): Promise<QaRequestRow | null> {
  return queryOne<QaRequestRow>(
    'SELECT id, user_id, idempotency_key, question_hash, section_id, outcome, charged, response FROM qa_requests WHERE user_id = $1 AND idempotency_key = $2',
    [userId, idempotencyKey],
  )
}

export async function insertQaRequest(input: {
  id: string
  userId: string
  idempotencyKey: string
  questionHash: string
  sectionId: string | null
  outcome: 'answered' | 'not_covered'
  charged: number
  response: unknown
}): Promise<void> {
  await query(
    `INSERT INTO qa_requests (id, user_id, idempotency_key, question_hash, section_id, outcome, charged, response)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [
      input.id,
      input.userId,
      input.idempotencyKey,
      input.questionHash,
      input.sectionId,
      input.outcome,
      input.charged,
      JSON.stringify(input.response),
    ],
  )
}

