import type { ToolCatalogItemView } from '@trend-suite/contracts'

/**
 * 工具接口目录的纯逻辑（条目键 / 筛选）：组件只负责渲染。
 * 目录是只读聚合视图——内置工具与已启用外部 MCP 工具的真实 Schema。
 */

/** 条目唯一键：来源 + 所属 MCP 服务 + 工具名（同名内置工具与外部工具可并存）。 */
export function toolKey(item: ToolCatalogItemView): string {
  return `${item.source}:${item.mcpServerId ?? 'builtin'}:${item.name}`
}

/**
 * 按分组与关键词筛选。关键词与工具名完全相等时只给精确命中（命令行式直达），
 * 否则在名称 / 中文工序名 / 分组 / 说明 / 提示短语 / Schema 里做包含匹配。
 */
export function filterTools(
  items: readonly ToolCatalogItemView[],
  filters: { group: string; query: string },
): ToolCatalogItemView[] {
  const query = filters.query.trim().toLowerCase()
  const inGroup = items.filter((item) => filters.group === 'all' || item.group === filters.group)
  if (!query) return inGroup
  const exact = inGroup.filter((item) => item.name.toLowerCase() === query)
  if (exact.length > 0) return exact
  return inGroup.filter((item) =>
    [
      item.name,
      item.label,
      item.sectionLabel ?? '',
      item.group,
      item.description,
      item.promptHint ?? '',
      item.uiHint ?? '',
      item.mcpServerName ?? '',
      item.exposedByMcpServer ? '对外 mcp' : '',
      JSON.stringify(item.inputSchema),
    ]
      .join(' ')
      .toLowerCase()
      .includes(query),
  )
}
