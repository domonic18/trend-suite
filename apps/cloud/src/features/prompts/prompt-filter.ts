import type { PromptCatalogResponse, PromptGroupView, PromptTemplateView } from '@trend-suite/contracts'

/**
 * 提示词目录的纯逻辑（预览行 / 筛选）：组件只负责渲染。
 * 仓库里的 YAML 文件是唯一真相源，这里只做只读检索。
 */

export type PromptGroupMatch = { group: PromptGroupView; templates: PromptTemplateView[] }

/** 模板正文的第一行有效内容（跳过空行与标题行），截断到 96 字。 */
export function firstPreviewLine(body: string): string {
  const line = body
    .split('\n')
    .map((item) => item.trim())
    .find((item) => item.length > 0 && !item.startsWith('#'))
  return (line ?? body.trim()).slice(0, 96)
}

function matchesText(query: string, ...values: string[]): boolean {
  if (!query) return true
  return values.some((value) => value.toLowerCase().includes(query))
}

/**
 * 按层级与关键词筛选：关键词命中文件（组名 / 路径 / 标题 / 层级）时整组保留，
 * 否则只留命中的模板；空组丢弃。
 */
export function filterPromptGroups(
  catalog: PromptCatalogResponse | null,
  filters: { layer: string; query: string },
): PromptGroupMatch[] {
  if (!catalog) return []
  const query = filters.query.trim().toLowerCase()
  return catalog.groups
    .filter((group) => filters.layer === 'all' || group.layer === filters.layer)
    .map((group) => {
      const groupMatched = matchesText(query, group.group, group.file, group.title, group.layer)
      const templates = groupMatched
        ? group.templates
        : group.templates.filter((tpl) =>
            matchesText(
              query,
              tpl.id,
              tpl.key,
              tpl.body,
              ...tpl.params,
              ...tpl.callers.map((caller) => `${caller.file}:${caller.line}`),
            ),
          )
      return { group, templates }
    })
    .filter((item) => item.templates.length > 0)
}

/** 目录里出现过的层级（去重，顺序随首次出现）。 */
export function promptLayers(catalog: PromptCatalogResponse | null): string[] {
  if (!catalog) return []
  return [...new Set(catalog.groups.map((group) => group.layer))]
}
