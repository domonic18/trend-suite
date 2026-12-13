import 'server-only'
import {
  createMcpServerRequest,
  mcpTestResultView,
  mcpToolDescriptor,
  testMcpServerRequest,
  updateMcpServerRequest,
  type CreateMcpServerRequest,
  type McpAuthKind,
  type McpLane,
  type McpServerView,
  type McpTestResultView,
  type McpToolDescriptor,
  type McpTransport,
  type TestMcpServerRequest,
  type UpdateMcpServerRequest,
} from '@trend-suite/contracts'
import { query, queryOne } from '@/server/lib/db'
import {
  KeySealUnavailableError,
  maskSecret,
  openSecret,
  sealSecret,
} from '@/server/lib/crypto'
import { newId } from '@/server/lib/ids'
import { badRequest, conflict, firstIssueOf, HttpError, notFound } from '@/server/lib/http'
import { validateMcpUrl } from './url'
import { clearMcpSessionCache, discoverMcpTools } from './client'

export type McpServerRow = {
  id: string
  name: string
  transport: string
  url: string
  auth_kind: string
  auth_secret: string | null
  auth_hint: string | null
  lanes: string[]
  enabled: boolean
  tools: unknown
  tools_refreshed_at: Date | null
  last_test: unknown
  revision: number
  created_by: string | null
  created_at: Date
  updated_at: Date
}

const SERVER_COLUMNS = [
  'id',
  'name',
  'transport',
  'url',
  'auth_kind',
  'auth_secret',
  'auth_hint',
  'lanes',
  'enabled',
  'tools',
  'tools_refreshed_at',
  'last_test',
  'revision',
  'created_by',
  'created_at',
  'updated_at',
].join(', ')

function parseToolsColumn(raw: unknown): McpToolDescriptor[] {
  if (!Array.isArray(raw)) return []
  const out: McpToolDescriptor[] = []
  for (const item of raw) {
    const parsed = mcpToolDescriptor.safeParse(item)
    if (parsed.success) out.push(parsed.data)
  }
  return out
}

function parseLastTestColumn(raw: unknown): McpTestResultView | null {
  if (!raw || typeof raw !== 'object') return null
  const parsed = mcpTestResultView.safeParse(raw)
  return parsed.success ? parsed.data : null
}

function parseLanesColumn(raw: string[]): McpLane[] {
  const valid = raw.filter((l): l is McpLane => l === 'chat' || l === 'section')
  return valid.length > 0 ? valid : ['chat', 'section']
}

function toServerView(row: McpServerRow): McpServerView {
  return {
    id: row.id,
    name: row.name,
    transport: row.transport === 'sse' ? 'sse' : 'streamable_http',
    url: row.url,
    authKind: row.auth_kind === 'bearer' ? 'bearer' : 'none',
    authHint: row.auth_hint,
    hasSecret: Boolean(row.auth_secret),
    lanes: parseLanesColumn(row.lanes),
    enabled: row.enabled,
    tools: parseToolsColumn(row.tools),
    toolsRefreshedAt: row.tools_refreshed_at ? row.tools_refreshed_at.toISOString() : null,
    lastTest: parseLastTestColumn(row.last_test),
    revision: row.revision,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }
}

function sealOrThrow(plain: string): string {
  try {
    return sealSecret(plain)
  } catch (err) {
    if (err instanceof KeySealUnavailableError) {
      throw new HttpError(503, 'internal_error', '未配置凭据加密主密钥（CREDENTIAL_ENCRYPTION_KEY），暂无法保存 Bearer 令牌')
    }
    throw err
  }
}

export async function listMcpServers(): Promise<McpServerView[]> {
  const rows = await query<McpServerRow>(
    `SELECT ${SERVER_COLUMNS} FROM mcp_servers ORDER BY created_at DESC`,
  )
  return rows.map(toServerView)
}

export async function listEnabledMcpServerRows(lane?: McpLane): Promise<McpServerRow[]> {
  if (lane) {
    return query<McpServerRow>(
      `SELECT ${SERVER_COLUMNS}
       FROM mcp_servers
       WHERE enabled = true AND $1 = ANY(lanes)
       ORDER BY created_at ASC`,
      [lane],
    )
  }
  return query<McpServerRow>(
    `SELECT ${SERVER_COLUMNS}
     FROM mcp_servers
     WHERE enabled = true
     ORDER BY created_at ASC`,
  )
}

export async function createMcpServer(
  actorId: string,
  input: CreateMcpServerRequest | unknown,
): Promise<McpServerView> {
  const parsed = createMcpServerRequest.safeParse(input)
  if (!parsed.success) {
    throw badRequest('MCP 服务参数不合法', firstIssueOf(parsed.error))
  }
  const data = parsed.data
  const urlCheck = validateMcpUrl(data.url, data.authKind)
  if (!urlCheck.ok) {
    throw badRequest(urlCheck.message, { path: 'url', message: urlCheck.message })
  }

  let authSecret: string | null = null
  let authHint: string | null = null
  if (data.authKind === 'bearer') {
    const trimmedSecret = data.authSecret.trim()
    if (!trimmedSecret) {
      throw badRequest('Bearer 认证必须填写访问令牌', {
        path: 'authSecret',
        message: 'Bearer 认证必须填写访问令牌',
      })
    }
    authSecret = sealOrThrow(trimmedSecret)
    authHint = maskSecret(trimmedSecret)
  }

  const id = newId('mcpServer')
  const row = await queryOne<McpServerRow>(
    `INSERT INTO mcp_servers
       (id, name, transport, url, auth_kind, auth_secret, auth_hint, lanes, enabled, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, $10)
     RETURNING ${SERVER_COLUMNS}`,
    [
      id,
      data.name,
      data.transport,
      urlCheck.normalized,
      data.authKind,
      authSecret,
      authHint,
      data.lanes,
      data.enabled,
      actorId,
    ],
  )
  if (!row) throw new Error('创建 MCP 服务失败')
  return toServerView(row)
}

export async function updateMcpServer(
  id: string,
  input: UpdateMcpServerRequest | unknown,
): Promise<McpServerView> {
  const parsed = updateMcpServerRequest.safeParse(input)
  if (!parsed.success) {
    throw badRequest('MCP 服务更新参数不合法', firstIssueOf(parsed.error))
  }
  const patch = parsed.data

  const existing = await queryOne<McpServerRow>(
    `SELECT ${SERVER_COLUMNS} FROM mcp_servers WHERE id = $1`,
    [id],
  )
  if (!existing) throw notFound('MCP 服务不存在')
  if (existing.revision !== patch.revision) {
    throw conflict('该 MCP 服务配置已被他人修改，请刷新后重试')
  }

  const nextName = patch.name ?? existing.name
  const nextTransport: McpTransport =
    patch.transport ?? (existing.transport === 'sse' ? 'sse' : 'streamable_http')
  const nextAuthKind: McpAuthKind =
    patch.authKind ?? (existing.auth_kind === 'bearer' ? 'bearer' : 'none')
  const nextRawUrl = patch.url ?? existing.url
  const nextLanes = patch.lanes ?? parseLanesColumn(existing.lanes)
  const nextEnabled = patch.enabled ?? existing.enabled

  const urlCheck = validateMcpUrl(nextRawUrl, nextAuthKind)
  if (!urlCheck.ok) {
    throw badRequest(urlCheck.message, { path: 'url', message: urlCheck.message })
  }

  let nextAuthSecret: string | null = existing.auth_secret
  let nextAuthHint: string | null = existing.auth_hint
  if (nextAuthKind === 'none') {
    nextAuthSecret = null
    nextAuthHint = null
  } else {
    const provided = patch.authSecret?.trim() ?? ''
    if (provided.length > 0) {
      nextAuthSecret = sealOrThrow(provided)
      nextAuthHint = maskSecret(provided)
    } else if (!existing.auth_secret) {
      throw badRequest('切换为 Bearer 认证时必须填写访问令牌', {
        path: 'authSecret',
        message: '切换为 Bearer 认证时必须填写访问令牌',
      })
    }
  }

  const updated = await queryOne<McpServerRow>(
    `UPDATE mcp_servers
     SET name = $1,
         transport = $2,
         url = $3,
         auth_kind = $4,
         auth_secret = $5,
         auth_hint = $6,
         lanes = $7::text[],
         enabled = $8,
         revision = revision + 1,
         updated_at = now()
     WHERE id = $9 AND revision = $10
     RETURNING ${SERVER_COLUMNS}`,
    [
      nextName,
      nextTransport,
      urlCheck.normalized,
      nextAuthKind,
      nextAuthSecret,
      nextAuthHint,
      nextLanes,
      nextEnabled,
      id,
      patch.revision,
    ],
  )
  if (!updated) {
    throw conflict('该 MCP 服务配置已被他人修改，请刷新后重试')
  }
  clearMcpSessionCache(id)
  return toServerView(updated)
}

export async function deleteMcpServer(id: string): Promise<void> {
  const deleted = await queryOne<{ id: string }>(
    `DELETE FROM mcp_servers WHERE id = $1 RETURNING id`,
    [id],
  )
  if (!deleted) throw notFound('MCP 服务不存在')
  clearMcpSessionCache(id)
}

/**
 * 先测后存：仅探测与发现工具清单，不落库也不修改启用态。
 * 编辑已保存服务且令牌留空时，传入 serverId 可沿用库中密文测试。
 */
export async function testMcpServerConnection(
  input: TestMcpServerRequest | unknown,
): Promise<McpTestResultView> {
  const parsed = testMcpServerRequest.safeParse(input)
  if (!parsed.success) {
    throw badRequest('测试连接参数不合法', firstIssueOf(parsed.error))
  }
  const data = parsed.data
  const urlCheck = validateMcpUrl(data.url, data.authKind)
  if (!urlCheck.ok) {
    throw badRequest(urlCheck.message, { path: 'url', message: urlCheck.message })
  }

  let authToken: string | null = null
  if (data.authKind === 'bearer') {
    const provided = data.authSecret.trim()
    if (provided.length > 0) {
      authToken = provided
    } else if (data.serverId) {
      const saved = await queryOne<{ auth_secret: string | null }>(
        `SELECT auth_secret FROM mcp_servers WHERE id = $1`,
        [data.serverId],
      )
      if (!saved) throw notFound('MCP 服务不存在')
      authToken = openSecret(saved.auth_secret)
      if (!authToken) {
        throw badRequest('已保存的 Bearer 令牌无法解密或不存在，请重新填写', {
          path: 'authSecret',
          message: '请填写访问令牌',
        })
      }
    } else {
      throw badRequest('测试 Bearer 连接前请先填写访问令牌', {
        path: 'authSecret',
        message: '请填写访问令牌',
      })
    }
  }

  const started = Date.now()
  const checkedAt = new Date().toISOString()
  try {
    const discovery = await discoverMcpTools({
      transport: data.transport,
      url: urlCheck.normalized,
      authToken,
    })
    return {
      ok: true,
      checkedAt,
      latencyMs: discovery.latencyMs,
      toolCount: discovery.tools.length,
      tools: discovery.tools,
      ...(discovery.serverName !== undefined ? { serverName: discovery.serverName } : {}),
      ...(discovery.serverVersion !== undefined ? { serverVersion: discovery.serverVersion } : {}),
    }
  } catch (err) {
    return {
      ok: false,
      checkedAt,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function refreshMcpServerTools(id: string): Promise<McpServerView> {
  const existing = await queryOne<McpServerRow>(
    `SELECT ${SERVER_COLUMNS} FROM mcp_servers WHERE id = $1`,
    [id],
  )
  if (!existing) throw notFound('MCP 服务不存在')

  const transport: McpTransport = existing.transport === 'sse' ? 'sse' : 'streamable_http'
  const authKind: McpAuthKind = existing.auth_kind === 'bearer' ? 'bearer' : 'none'
  let authToken: string | null = null
  if (authKind === 'bearer') {
    authToken = openSecret(existing.auth_secret)
    if (!authToken) {
      const failedTest: McpTestResultView = {
        ok: false,
        checkedAt: new Date().toISOString(),
        latencyMs: 0,
        error: '无法解密已保存的 Bearer 令牌，请检查 CREDENTIAL_ENCRYPTION_KEY 或重新保存令牌',
      }
      const row = await queryOne<McpServerRow>(
        `UPDATE mcp_servers SET last_test = $1::jsonb, updated_at = now() WHERE id = $2 RETURNING ${SERVER_COLUMNS}`,
        [JSON.stringify(failedTest), id],
      )
      return toServerView(row ?? existing)
    }
  }

  clearMcpSessionCache(id)
  const started = Date.now()
  const checkedAt = new Date().toISOString()

  try {
    const discovery = await discoverMcpTools({
      transport,
      url: existing.url,
      authToken,
      cacheKey: id,
    })
    const testRecord: McpTestResultView = {
      ok: true,
      checkedAt,
      latencyMs: discovery.latencyMs,
      toolCount: discovery.tools.length,
      ...(discovery.serverName !== undefined ? { serverName: discovery.serverName } : {}),
      ...(discovery.serverVersion !== undefined ? { serverVersion: discovery.serverVersion } : {}),
    }
    const updated = await queryOne<McpServerRow>(
      `UPDATE mcp_servers
       SET tools = $1::jsonb,
           tools_refreshed_at = now(),
           last_test = $2::jsonb,
           updated_at = now()
       WHERE id = $3
       RETURNING ${SERVER_COLUMNS}`,
      [JSON.stringify(discovery.tools), JSON.stringify(testRecord), id],
    )
    return toServerView(updated ?? existing)
  } catch (err) {
    const testRecord: McpTestResultView = {
      ok: false,
      checkedAt,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    }
    const updated = await queryOne<McpServerRow>(
      `UPDATE mcp_servers
       SET last_test = $1::jsonb,
           updated_at = now()
       WHERE id = $2
       RETURNING ${SERVER_COLUMNS}`,
      [JSON.stringify(testRecord), id],
    )
    return toServerView(updated ?? existing)
  }
}
