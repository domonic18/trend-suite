import 'server-only'
import { timingSafeEqual } from 'node:crypto'
import {
  createApiTokenRequest,
  isWorkbenchRole,
  userRole,
  type ApiTokenCreatedView,
  type ApiTokenScope,
  type ApiTokenView,
  type CreateApiTokenRequest,
  type SessionUser,
} from '@trend-suite/contracts'
import { query, queryOne } from '@/server/lib/db'
import { generateToken, hashToken } from '@/server/lib/crypto'
import { newId } from '@/server/lib/ids'
import { badRequest, firstIssueOf, notFound } from '@/server/lib/http'

export const API_TOKEN_PREFIX = 'tsk_'
export const OUTBOUND_MCP_ENDPOINT_PATH = '/v1/mcp'
const PREFIX_LEN = 12
const LAST_USED_THROTTLE_MS = 60_000

type ApiTokenRow = {
  id: string
  owner_id: string
  name: string
  description: string | null
  token_hash: string
  prefix: string
  scope: string
  created_at: Date
  last_used_at: Date | null
  expires_at: Date | null
  revoked_at: Date | null
  owner_username: string
  owner_display_name: string | null
  owner_role?: string
  owner_status?: string
}

function isTokenActive(row: Pick<ApiTokenRow, 'revoked_at' | 'expires_at'>, now = Date.now()): boolean {
  if (row.revoked_at !== null) return false
  if (row.expires_at !== null && row.expires_at.getTime() <= now) return false
  return true
}

function toTokenView(row: ApiTokenRow): ApiTokenView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    prefix: row.prefix,
    scope: row.scope === 'read_write' ? 'read_write' : 'read',
    ownerId: row.owner_id,
    ownerName: row.owner_display_name?.trim() || row.owner_username,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at ? row.last_used_at.toISOString() : null,
    expiresAt: row.expires_at ? row.expires_at.toISOString() : null,
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    active: isTokenActive(row),
  }
}

export async function listApiTokens(): Promise<ApiTokenView[]> {
  const rows = await query<ApiTokenRow>(
    `SELECT t.id, t.owner_id, t.name, t.description, t.token_hash, t.prefix, t.scope,
            t.created_at, t.last_used_at, t.expires_at, t.revoked_at,
            u.username AS owner_username, u.display_name AS owner_display_name
     FROM api_tokens t
     JOIN users u ON u.id = t.owner_id
     ORDER BY t.created_at DESC`,
  )
  return rows.map(toTokenView)
}

export async function createApiToken(
  actor: SessionUser,
  input: CreateApiTokenRequest | unknown,
): Promise<ApiTokenCreatedView> {
  const parsed = createApiTokenRequest.safeParse(input)
  if (!parsed.success) {
    throw badRequest('令牌参数不合法', firstIssueOf(parsed.error))
  }
  const { name, description, scope, expiresInDays } = parsed.data
  const id = newId('apiToken')
  const rawToken = `${API_TOKEN_PREFIX}${generateToken()}`
  const prefix = rawToken.slice(0, PREFIX_LEN)
  const tokenHash = hashToken(rawToken)
  const expiresAt =
    expiresInDays !== null ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000) : null
  const cleanDescription = description.length > 0 ? description : null

  const row = await queryOne<Omit<ApiTokenRow, 'owner_username' | 'owner_display_name'>>(
    `INSERT INTO api_tokens (id, owner_id, name, description, token_hash, prefix, scope, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, owner_id, name, description, token_hash, prefix, scope,
               created_at, last_used_at, expires_at, revoked_at`,
    [id, actor.id, name, cleanDescription, tokenHash, prefix, scope, expiresAt],
  )
  if (!row) throw new Error('创建 API 令牌失败')

  return {
    token: toTokenView({
      ...row,
      owner_username: actor.username,
      owner_display_name: actor.displayName,
    }),
    rawToken,
  }
}

export async function revokeApiToken(id: string): Promise<void> {
  const existing = await queryOne<{ id: string }>(
    `SELECT id FROM api_tokens WHERE id = $1`,
    [id],
  )
  if (!existing) throw notFound('API 令牌不存在')
  await query(
    `UPDATE api_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1`,
    [id],
  )
}

export type AuthenticatedApiToken = {
  tokenId: string
  scope: ApiTokenScope
  user: SessionUser
}

function hashesEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length) return false
  const a = Buffer.from(aHex, 'hex')
  const b = Buffer.from(bHex, 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * 按前缀查找 + 恒定时间比对 SHA-256 哈希；同时实时校验所属账号状态与工作台角色。
 * 命中后按 ≥60 秒节流刷新 last_used_at，避免高频调用打热写。
 */
export async function authenticateApiToken(rawToken: string): Promise<AuthenticatedApiToken | null> {
  if (!rawToken.startsWith(API_TOKEN_PREFIX) || rawToken.length < PREFIX_LEN + 8) {
    return null
  }
  const prefix = rawToken.slice(0, PREFIX_LEN)
  const expectedHash = hashToken(rawToken)
  const rows = await query<ApiTokenRow>(
    `SELECT t.id, t.owner_id, t.name, t.description, t.token_hash, t.prefix, t.scope,
            t.created_at, t.last_used_at, t.expires_at, t.revoked_at,
            u.username AS owner_username, u.display_name AS owner_display_name,
            u.role AS owner_role, u.status AS owner_status
     FROM api_tokens t
     JOIN users u ON u.id = t.owner_id
     WHERE t.prefix = $1`,
    [prefix],
  )
  const now = Date.now()
  let matched: ApiTokenRow | null = null
  for (const row of rows) {
    if (hashesEqual(row.token_hash, expectedHash)) {
      matched = row
      break
    }
  }
  if (!matched) return null
  if (!isTokenActive(matched, now)) return null
  if (matched.owner_status !== 'active') return null
  const parsedRole = userRole.safeParse(matched.owner_role)
  if (!parsedRole.success || !isWorkbenchRole(parsedRole.data)) return null

  if (!matched.last_used_at || now - matched.last_used_at.getTime() >= LAST_USED_THROTTLE_MS) {
    void query(`UPDATE api_tokens SET last_used_at = now() WHERE id = $1`, [matched.id]).catch(
      () => undefined,
    )
  }

  return {
    tokenId: matched.id,
    scope: matched.scope === 'read_write' ? 'read_write' : 'read',
    user: {
      id: matched.owner_id,
      username: matched.owner_username,
      displayName: matched.owner_display_name,
      role: parsedRole.data,
      // 工作台令牌只发给 producer/operator/admin（非学员），不受课程权限门禁
      courseAccess: true,
    },
  }
}
