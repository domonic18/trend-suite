import 'server-only'
import {
  mcpTestResultView,
  mcpToolDescriptor,
  type McpLane,
  type McpServerView,
  type McpTestResultView,
  type McpToolDescriptor,
} from '@trend-suite/contracts'
import { query, queryOne } from '@/server/lib/db'

/**
 * MCP 服务注册表的落库动作（mcp 域的 repo 层）：行类型、列解析与 CRUD。
 * 请求校验（zod / URL）、令牌加密与错误语义在 servers.ts（service 层）。
 */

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

export function parseLanesColumn(raw: string[]): McpLane[] {
  const valid = raw.filter((l): l is McpLane => l === 'chat' || l === 'section')
  return valid.length > 0 ? valid : ['chat', 'section']
}

export function toServerView(row: McpServerRow): McpServerView {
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

export function listMcpServerRows(): Promise<McpServerRow[]> {
  return query<McpServerRow>(
    `SELECT ${SERVER_COLUMNS} FROM mcp_servers ORDER BY created_at DESC`,
  )
}

export function listEnabledMcpServerRows(lane?: McpLane): Promise<McpServerRow[]> {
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

export function findMcpServerRow(id: string): Promise<McpServerRow | null> {
  return queryOne<McpServerRow>(
    `SELECT ${SERVER_COLUMNS} FROM mcp_servers WHERE id = $1`,
    [id],
  )
}

export async function insertMcpServerRow(input: {
  id: string
  name: string
  transport: string
  url: string
  authKind: string
  authSecret: string | null
  authHint: string | null
  lanes: string[]
  enabled: boolean
  createdBy: string
}): Promise<McpServerRow> {
  const row = await queryOne<McpServerRow>(
    `INSERT INTO mcp_servers
       (id, name, transport, url, auth_kind, auth_secret, auth_hint, lanes, enabled, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, $10)
     RETURNING ${SERVER_COLUMNS}`,
    [
      input.id,
      input.name,
      input.transport,
      input.url,
      input.authKind,
      input.authSecret,
      input.authHint,
      input.lanes,
      input.enabled,
      input.createdBy,
    ],
  )
  if (!row) throw new Error('创建 MCP 服务失败')
  return row
}

/** 乐观锁更新：revision 不匹配（被他人改过）返回 null，冲突语义由调用方定。 */
export function updateMcpServerRow(
  id: string,
  expectedRevision: number,
  next: {
    name: string
    transport: string
    url: string
    authKind: string
    authSecret: string | null
    authHint: string | null
    lanes: string[]
    enabled: boolean
  },
): Promise<McpServerRow | null> {
  return queryOne<McpServerRow>(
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
      next.name,
      next.transport,
      next.url,
      next.authKind,
      next.authSecret,
      next.authHint,
      next.lanes,
      next.enabled,
      id,
      expectedRevision,
    ],
  )
}

export async function deleteMcpServerRow(id: string): Promise<boolean> {
  const deleted = await queryOne<{ id: string }>(
    `DELETE FROM mcp_servers WHERE id = $1 RETURNING id`,
    [id],
  )
  return deleted !== null
}

/** 仅取密文列（测试连接沿用已存令牌用，不整行读）。 */
export function findMcpServerSecret(id: string): Promise<{ auth_secret: string | null } | null> {
  return queryOne<{ auth_secret: string | null }>(
    `SELECT auth_secret FROM mcp_servers WHERE id = $1`,
    [id],
  )
}

export function setMcpServerLastTest(
  id: string,
  test: McpTestResultView,
): Promise<McpServerRow | null> {
  return queryOne<McpServerRow>(
    `UPDATE mcp_servers SET last_test = $1::jsonb, updated_at = now() WHERE id = $2 RETURNING ${SERVER_COLUMNS}`,
    [JSON.stringify(test), id],
  )
}

export function setMcpServerToolsWithTest(
  id: string,
  tools: McpToolDescriptor[],
  test: McpTestResultView,
): Promise<McpServerRow | null> {
  return queryOne<McpServerRow>(
    `UPDATE mcp_servers
     SET tools = $1::jsonb,
         tools_refreshed_at = now(),
         last_test = $2::jsonb,
         updated_at = now()
     WHERE id = $3
     RETURNING ${SERVER_COLUMNS}`,
    [JSON.stringify(tools), JSON.stringify(test), id],
  )
}
