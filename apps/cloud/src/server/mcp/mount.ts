import 'server-only'
import { DynamicStructuredTool } from '@langchain/core/tools'
import {
  mcpToolDescriptor,
  type McpLane,
  type McpToolDescriptor,
  type McpTransport,
  type ToolCatalogItemView,
} from '@trend-suite/contracts'
import { openSecret } from '@/server/lib/crypto'
import { callMcpTool } from './client'
import { listEnabledMcpServerRows, type McpServerRow } from './servers'

export const MAX_MCP_TOOL_NAME_LEN = 64
export const MAX_MCP_TOOL_RESULT_CHARS = 20_000

/**
 * 命名空间隔离工具名：`mcp_<serverId后6位>_<sanitized>`，上限 64 字符防模型协议超限，
 * 同服务内若出现清洗后重名则自动追加 `_2`、`_3` 后缀避免碰撞。
 */
export function buildMcpToolName(
  serverId: string,
  remoteToolName: string,
  usedNames?: Set<string>,
): string {
  const cleanId = serverId.replace(/[^A-Za-z0-9]/g, '')
  const suffix = cleanId.slice(-6) || 'srv'
  const sanitized =
    remoteToolName
      .replace(/[^A-Za-z0-9_]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '') || 'tool'

  const prefix = `mcp_${suffix}_`
  const maxBody = Math.max(1, MAX_MCP_TOOL_NAME_LEN - prefix.length)
  let candidate = `${prefix}${sanitized.slice(0, maxBody)}`

  if (usedNames) {
    let idx = 2
    while (usedNames.has(candidate)) {
      const tag = `_${idx}`
      const bodyLen = Math.max(1, MAX_MCP_TOOL_NAME_LEN - prefix.length - tag.length)
      candidate = `${prefix}${sanitized.slice(0, bodyLen)}${tag}`
      idx += 1
    }
    usedNames.add(candidate)
  }
  return candidate
}

export function mcpToolDisplayLabel(remoteToolName: string): string {
  return `外部工具·${remoteToolName}`
}

function truncateResult(text: string): string {
  if (text.length <= MAX_MCP_TOOL_RESULT_CHARS) return text
  return `${text.slice(0, MAX_MCP_TOOL_RESULT_CHARS)}…[已截断，原文 ${text.length} 字符]`
}

function parseServerTools(raw: unknown): McpToolDescriptor[] {
  if (!Array.isArray(raw)) return []
  const out: McpToolDescriptor[] = []
  for (const item of raw) {
    const parsed = mcpToolDescriptor.safeParse(item)
    if (parsed.success) out.push(parsed.data)
  }
  return out
}

function normalizeJsonSchema(schema: Record<string, unknown>): Record<string, unknown> {
  if (typeof schema['type'] === 'string') return schema
  return { type: 'object', properties: {}, ...schema }
}

export type MountedMcpToolset = {
  tools: DynamicStructuredTool[]
  toolListText: string
}

/**
 * 纯构建器（无 DB 依赖，方便单测）：将启用服务列表封装为命名空间隔离的 LangChain 工具。
 */
export function buildMcpToolsetFromRows(
  rows: readonly McpServerRow[],
  options?: {
    callTool?: typeof callMcpTool
    resolveSecret?: (sealed: string | null) => string | null
  },
): MountedMcpToolset {
  const invoke = options?.callTool ?? callMcpTool
  const decrypt = options?.resolveSecret ?? openSecret

  const tools: DynamicStructuredTool[] = []
  const promptLines: string[] = []
  const usedNames = new Set<string>()

  for (const row of rows) {
    const descriptors = parseServerTools(row.tools)
    if (descriptors.length === 0) continue

    const authKind = row.auth_kind === 'bearer' ? 'bearer' : 'none'
    let authToken: string | null = null
    if (authKind === 'bearer') {
      authToken = decrypt(row.auth_secret)
      if (!authToken) {
        console.warn('[mcp] 跳过无法解密 Bearer 令牌的外部服务', row.id, row.name)
        continue
      }
    }

    const transport: McpTransport = row.transport === 'sse' ? 'sse' : 'streamable_http'

    for (const desc of descriptors) {
      const namespacedName = buildMcpToolName(row.id, desc.name, usedNames)
      const description = desc.description
        ? `[外部MCP·${row.name}] ${desc.description}`
        : `[外部MCP·${row.name}] 调用外部工具 ${desc.name}`
      const schema = normalizeJsonSchema(desc.inputSchema)

      const lcTool = new DynamicStructuredTool({
        name: namespacedName,
        description,
        schema: schema as never,
        func: async (input: Record<string, unknown>) => {
          try {
            const outcome = await invoke(
              { transport, url: row.url, authToken, cacheKey: row.id },
              desc.name,
              input && typeof input === 'object' ? input : {},
            )
            const body = truncateResult(outcome.text)
            if (!outcome.ok) {
              return `ERROR:${body || '外部 MCP 工具返回错误'}`
            }
            return body
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err)
            return `ERROR:外部 MCP 服务「${row.name}」调用失败：${msg}`
          }
        },
      })

      tools.push(lcTool)
      const shortDesc = desc.description ? desc.description.replace(/\s+/g, ' ').slice(0, 120) : desc.name
      promptLines.push(`- ${namespacedName}（来自「${row.name}」/${desc.name}）：${shortDesc}`)
    }
  }

  return {
    tools,
    toolListText: promptLines.join('\n'),
  }
}

/**
 * 为指定 Agent 车道加载已启用的第三方 MCP 工具。
 * 整段兜底降级为空：数据库或外部服务异常绝不阻断课程对话与逐节制作。
 */
export async function loadMcpToolsFor(lane: McpLane): Promise<MountedMcpToolset> {
  try {
    const rows = await listEnabledMcpServerRows(lane)
    if (rows.length === 0) return { tools: [], toolListText: '' }
    return buildMcpToolsetFromRows(rows)
  } catch (err) {
    console.warn('[mcp] 加载外部 MCP 工具失败，已降级为空', lane, err)
    return { tools: [], toolListText: '' }
  }
}

/** 供 /v1/ops/tools 工具目录聚合展示全部已启用第三方 MCP 工具。 */
export async function listMcpCatalogItems(): Promise<ToolCatalogItemView[]> {
  try {
    const rows = await listEnabledMcpServerRows()
    const items: ToolCatalogItemView[] = []
    const usedNames = new Set<string>()
    for (const row of rows) {
      const descriptors = parseServerTools(row.tools)
      const lanes = row.lanes.filter((l): l is McpLane => l === 'chat' || l === 'section')
      for (const desc of descriptors) {
        const namespacedName = buildMcpToolName(row.id, desc.name, usedNames)
        items.push({
          name: namespacedName,
          label: mcpToolDisplayLabel(desc.name),
          sectionLabel: null,
          source: 'mcp',
          lane: 'mcp',
          group: `MCP · ${row.name}`,
          op: 'action',
          description: desc.description
            ? `[外部MCP·${row.name}] ${desc.description}`
            : `[外部MCP·${row.name}] ${desc.name}`,
          promptHint: null,
          uiHint: null,
          inputSchema: normalizeJsonSchema(desc.inputSchema),
          mcpServerId: row.id,
          mcpServerName: row.name,
          mcpLanes: lanes,
          exposedByMcpServer: false,
        })
      }
    }
    return items
  } catch (err) {
    console.warn('[mcp] 读取工具目录外部 MCP 条目失败，已降级为空', err)
    return []
  }
}
