'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Eye, PencilLine, Plug, RefreshCw, Search, Wrench, Zap } from 'lucide-react'
import type { ToolCatalogItemView, ToolCatalogResponse } from '@trend-suite/contracts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { fetchToolCatalog } from '../api'
import { ToolContract } from './ToolContract'

const ALL_GROUPS = '__all__'

const OP_LABELS: Record<ToolCatalogItemView['op'], string> = {
  read: '读取',
  write: '写入',
  search: '检索',
  action: '动作',
}

const LANE_LABELS: Record<'chat' | 'section', string> = {
  chat: '教师对话',
  section: '逐节生产',
}

function ToolOpIcon({ item, className = 'size-4' }: { item: ToolCatalogItemView; className?: string }) {
  if (item.source === 'mcp') return <Plug className={className} aria-hidden="true" />
  switch (item.op) {
    case 'read':
      return <Eye className={className} aria-hidden="true" />
    case 'write':
      return <PencilLine className={className} aria-hidden="true" />
    case 'search':
      return <Search className={className} aria-hidden="true" />
    case 'action':
      return <Zap className={className} aria-hidden="true" />
    default:
      return <Wrench className={className} aria-hidden="true" />
  }
}

function itemKey(item: ToolCatalogItemView): string {
  return `${item.source}:${item.mcpServerId ?? 'builtin'}:${item.name}`
}

function ToolInspector({ item }: { item: ToolCatalogItemView }) {
  return (
    <article className="catalog-inspector" aria-label="工具接口详情">
      <header className="catalog-inspector-head">
        <div className="catalog-inspector-icon" aria-hidden="true">
          <ToolOpIcon item={item} className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="catalog-eyebrow">
            <Badge variant="secondary">{item.group}</Badge>
            <Badge variant="outline">{OP_LABELS[item.op]}</Badge>
            <Badge variant="outline">
              {item.source === 'mcp' ? `MCP · ${item.mcpServerName ?? '外部服务'}` : '内置工具'}
            </Badge>
            {item.exposedByMcpServer ? <Badge variant="secondary">对外 MCP</Badge> : null}
            {item.sectionLabel ? <Badge variant="outline">节级口径：{item.sectionLabel}</Badge> : null}
            {item.mcpLanes.map((lane) => (
              <Badge key={lane} variant="secondary">
                挂载：{LANE_LABELS[lane]}
              </Badge>
            ))}
          </div>
          <h2>{item.label}</h2>
          <code className="catalog-path">{item.name}</code>
        </div>
      </header>

      {item.promptHint || item.uiHint ? (
        <div className="tool-hints-box">
          {item.promptHint ? (
            <div className="tool-hint-row">
              <span>提示词短语</span>
              <p>{item.promptHint}</p>
            </div>
          ) : null}
          {item.uiHint ? (
            <div className="tool-hint-row">
              <span>在途定向提示</span>
              <p>{item.uiHint}</p>
            </div>
          ) : null}
        </div>
      ) : null}

      <section className="catalog-section">
        <div className="catalog-section-head">
          <h3>输入参数</h3>
        </div>
        <ToolContract schema={item.inputSchema} />
      </section>

      <section className="catalog-section">
        <div className="catalog-section-head">
          <h3>模型侧工具说明（description）</h3>
        </div>
        <pre className="catalog-code">{item.description || '未提供工具说明。'}</pre>
      </section>
    </article>
  )
}

export function ToolCatalogPanel() {
  const [catalog, setCatalog] = useState<ToolCatalogResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState(ALL_GROUPS)
  const [selectedKey, setSelectedKey] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetchToolCatalog()
      setCatalog(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载工具目录失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const filtered = useMemo(() => {
    if (!catalog) return []
    const query = search.trim().toLowerCase()
    const inGroup = catalog.items.filter((item) => group === ALL_GROUPS || item.group === group)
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
  }, [catalog, group, search])

  const active = filtered.find((item) => itemKey(item) === selectedKey) ?? filtered[0] ?? null

  return (
    <section className="catalog-page">
      <header className="settings-head">
        <div>
          <h1>工具接口</h1>
          <p className="catalog-subtitle">
            只读查阅 Agent 各车道内置工具与已启用外部 MCP 工具的真实 JSON Schema、参数说明与模型侧描述。
          </p>
        </div>
      </header>

      {loading ? (
        <div className="catalog-skeleton">
          <Skeleton className="h-[38px] w-full" />
          <div className="catalog-layout">
            <Skeleton className="h-[360px]" />
            <Skeleton className="h-[460px]" />
          </div>
        </div>
      ) : error ? (
        <div className="settings-empty" role="alert">
          <h4>无法读取工具接口目录</h4>
          <p className="mt-1 text-xs">{error}</p>
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => void load()}>
            <RefreshCw className="size-3.5" aria-hidden="true" />
            重新加载
          </Button>
        </div>
      ) : (
        <>
          <div className="catalog-filters">
            <div className="catalog-search">
              <Search className="catalog-search-ico size-4" aria-hidden="true" />
              <Input
                type="search"
                className="pl-9"
                aria-label="搜索工具接口"
                placeholder="搜索工具名、中文工序名、参数字段或说明…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <Select value={group} onValueChange={setGroup}>
              <SelectTrigger className="w-[196px]" aria-label="按车道分组筛选">
                <SelectValue placeholder="全部分组" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_GROUPS}>全部分组</SelectItem>
                {(catalog?.groups ?? []).map((item) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <small className="catalog-count" aria-live="polite">
              {filtered.length} 个工具
            </small>
          </div>

          {active ? (
            <div className="catalog-layout">
              <nav className="catalog-list" aria-label="工具接口列表">
                {filtered.map((item) => {
                  const key = itemKey(item)
                  const isCurrent = itemKey(active) === key
                  return (
                    <button
                      key={key}
                      type="button"
                      className={isCurrent ? 'catalog-list-item on' : 'catalog-list-item'}
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => setSelectedKey(key)}
                    >
                      <span className="catalog-list-ico" aria-hidden="true">
                        <ToolOpIcon item={item} />
                      </span>
                      <span className="catalog-list-text">
                        <strong>{item.label}</strong>
                        <code>{item.name}</code>
                      </span>
                    </button>
                  )
                })}
              </nav>
              <ToolInspector key={itemKey(active)} item={active} />
            </div>
          ) : (
            <div className="settings-empty">
              <Search className="mx-auto size-5" aria-hidden="true" />
              <h4>没有匹配的工具接口</h4>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => {
                  setSearch('')
                  setGroup(ALL_GROUPS)
                }}
              >
                清除筛选
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
