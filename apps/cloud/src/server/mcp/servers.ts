import 'server-only'
import {
  createMcpServerRequest,
  testMcpServerRequest,
  updateMcpServerRequest,
  type CreateMcpServerRequest,
  type McpAuthKind,
  type McpServerView,
  type McpTestResultView,
  type McpTransport,
  type TestMcpServerRequest,
  type UpdateMcpServerRequest,
} from '@trend-suite/contracts'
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
import {
  deleteMcpServerRow,
  findMcpServerRow,
  findMcpServerSecret,
  insertMcpServerRow,
  listMcpServerRows,
  parseLanesColumn,
  setMcpServerLastTest,
  setMcpServerToolsWithTest,
  toServerView,
  updateMcpServerRow,
} from './servers-repo'

/**
 * MCP 服务注册表的 service 层：请求校验（zod / URL）、令牌加密、
 * 错误语义与连接测试编排。落库动作与列解析在 servers-repo.ts。
 * mount.ts 等消费方经本文件 re-export 取行级读口，保持既有导入不变。
 */

export { listEnabledMcpServerRows, type McpServerRow } from './servers-repo'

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
  const rows = await listMcpServerRows()
  return rows.map(toServerView)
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

  const row = await insertMcpServerRow({
    id: newId('mcpServer'),
    name: data.name,
    transport: data.transport,
    url: urlCheck.normalized,
    authKind: data.authKind,
    authSecret,
    authHint,
    lanes: data.lanes,
    enabled: data.enabled,
    createdBy: actorId,
  })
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

  const existing = await findMcpServerRow(id)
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

  const updated = await updateMcpServerRow(id, patch.revision, {
    name: nextName,
    transport: nextTransport,
    url: urlCheck.normalized,
    authKind: nextAuthKind,
    authSecret: nextAuthSecret,
    authHint: nextAuthHint,
    lanes: nextLanes,
    enabled: nextEnabled,
  })
  if (!updated) {
    throw conflict('该 MCP 服务配置已被他人修改，请刷新后重试')
  }
  clearMcpSessionCache(id)
  return toServerView(updated)
}

export async function deleteMcpServer(id: string): Promise<void> {
  if (!(await deleteMcpServerRow(id))) throw notFound('MCP 服务不存在')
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
      const saved = await findMcpServerSecret(data.serverId)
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
  const existing = await findMcpServerRow(id)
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
      const row = await setMcpServerLastTest(id, failedTest)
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
    const updated = await setMcpServerToolsWithTest(id, discovery.tools, testRecord)
    return toServerView(updated ?? existing)
  } catch (err) {
    const testRecord: McpTestResultView = {
      ok: false,
      checkedAt,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    }
    const updated = await setMcpServerLastTest(id, testRecord)
    return toServerView(updated ?? existing)
  }
}
