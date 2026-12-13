'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Code2, Copy, FileText, RefreshCw, Search } from 'lucide-react'
import type { PromptCatalogResponse, PromptGroupView, PromptTemplateView } from '@trend-suite/contracts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { fetchPromptCatalog } from '../api'

const ALL_LAYERS = '__all__'

function firstPreviewLine(body: string): string {
  const line = body
    .split('\n')
    .map((item) => item.trim())
    .find((item) => item.length > 0 && !item.startsWith('#'))
  return (line ?? body.trim()).slice(0, 96)
}

function CopyButton({ text, label = '复制' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  const onCopy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1600)
    })
  }

  return (
    <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onCopy}>
      {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
      {copied ? '已复制' : label}
    </Button>
  )
}

function YamlSourcePanel({
  group,
  open,
  onOpenChange,
  highlightRange,
  onClearHighlight,
}: {
  group: PromptGroupView
  open: boolean
  onOpenChange: (next: boolean) => void
  highlightRange: [number, number] | null
  onClearHighlight: () => void
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const keyLines = useMemo(
    () => new Map(group.templates.map((tpl) => [tpl.lineStart, tpl.key])),
    [group.templates],
  )
  const lines = useMemo(() => (open ? group.source.split('\n') : []), [group.source, open])

  useEffect(() => {
    if (!open || !highlightRange || !scrollRef.current) return
    const target = scrollRef.current.querySelector<HTMLElement>(`[data-line="${highlightRange[0]}"]`)
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [open, highlightRange])

  return (
    <details
      className="catalog-source"
      open={open}
      onToggle={(event) => onOpenChange(event.currentTarget.open)}
    >
      <summary>
        <span className="catalog-source-title">
          <Code2 className="size-4" aria-hidden="true" />
          查看完整 YAML 原文（{group.source.split('\n').length} 行）
        </span>
        {highlightRange ? (
          <span className="catalog-source-hi-tag">
            高亮 L{highlightRange[0]}–L{highlightRange[1]}
          </span>
        ) : null}
      </summary>
      {open ? (
        <div className="yaml-source-wrap">
          <div className="yaml-source-bar">
            <code className="catalog-path-inline">apps/cloud/{group.file}</code>
            <div className="flex items-center gap-1">
              {highlightRange ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={onClearHighlight}
                >
                  清除高亮
                </Button>
              ) : null}
              <CopyButton text={group.source} label="复制全文" />
            </div>
          </div>
          <div
            ref={scrollRef}
            className="yaml-source-scroll"
            role="region"
            aria-label={`${group.file} YAML 原文`}
            tabIndex={0}
          >
            <div className="yaml-lines" translate="no">
              {lines.map((line, index) => {
                const lineNo = index + 1
                const key = keyLines.get(lineNo)
                const keyEnd = key && line.startsWith(`${key}:`) ? key.length + 1 : 0
                const inRange =
                  highlightRange !== null && lineNo >= highlightRange[0] && lineNo <= highlightRange[1]
                return (
                  <div
                    key={lineNo}
                    data-line={lineNo}
                    className={inRange ? 'yaml-line is-highlighted' : 'yaml-line'}
                  >
                    <span className="yaml-ln" aria-hidden="true">
                      {lineNo}
                    </span>
                    <span className="yaml-code">
                      {keyEnd > 0 ? (
                        <>
                          <b className="yaml-key">{line.slice(0, keyEnd)}</b>
                          <span className="yaml-ind">{line.slice(keyEnd)}</span>
                        </>
                      ) : (
                        line || ' '
                      )}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      ) : null}
    </details>
  )
}

function PromptGroupInspector({
  group,
  templates,
}: {
  group: PromptGroupView
  templates: PromptTemplateView[]
}) {
  const [sourceOpen, setSourceOpen] = useState(false)
  const [highlightRange, setHighlightRange] = useState<[number, number] | null>(null)

  const locateInSource = (tpl: PromptTemplateView) => {
    setHighlightRange([tpl.lineStart, tpl.lineEnd])
    setSourceOpen(true)
  }

  return (
    <article className="catalog-inspector" aria-label="提示词详情">
      <header className="catalog-inspector-head">
        <div className="catalog-inspector-icon" aria-hidden="true">
          <FileText className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="catalog-eyebrow">
            <Badge variant="secondary">{group.layer}</Badge>
            <Badge variant="outline">只读真相源</Badge>
          </div>
          <h2>{group.title}</h2>
          <code className="catalog-path">apps/cloud/{group.file}</code>
        </div>
      </header>

      <YamlSourcePanel
        group={group}
        open={sourceOpen}
        onOpenChange={setSourceOpen}
        highlightRange={highlightRange}
        onClearHighlight={() => setHighlightRange(null)}
      />

      <section className="catalog-section">
        <div className="catalog-section-head">
          <h3>模板条目</h3>
          <small>{templates.length} 条</small>
        </div>
        <div className="catalog-entries">
          {templates.map((tpl) => (
            <details key={tpl.id} className="catalog-entry" open={templates.length === 1 || undefined}>
              <summary>
                <div className="catalog-entry-main">
                  <code className="catalog-entry-id">{tpl.id}</code>
                  <span className="catalog-entry-preview">{firstPreviewLine(tpl.body)}</span>
                </div>
                <span className="catalog-entry-stats">
                  L{tpl.lineStart}–{tpl.lineEnd} · {tpl.chars} 字
                </span>
              </summary>
              <div className="catalog-entry-body">
                <div className="catalog-meta-row">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => locateInSource(tpl)}
                  >
                    定位原文 L{tpl.lineStart}–L{tpl.lineEnd}
                  </Button>
                  <div className="catalog-chips">
                    {tpl.params.length > 0 ? (
                      tpl.params.map((param) => (
                        <code key={param} className="catalog-param-chip">
                          {`{{${param}}}`}
                        </code>
                      ))
                    ) : (
                      <span className="catalog-muted-chip">无占位符变量</span>
                    )}
                  </div>
                  <div className="ml-auto">
                    <CopyButton text={tpl.body} label="复制正文" />
                  </div>
                </div>
                {tpl.callers.length > 0 ? (
                  <div className="catalog-callers">
                    <span className="catalog-callers-label">调用方</span>
                    <div className="catalog-chips">
                      {tpl.callers.map((caller) => (
                        <code key={`${caller.file}:${caller.line}`} className="catalog-caller-chip">
                          {caller.file}:{caller.line}
                        </code>
                      ))}
                    </div>
                  </div>
                ) : null}
                <pre className="catalog-code">{tpl.body}</pre>
              </div>
            </details>
          ))}
        </div>
      </section>
    </article>
  )
}

export function PromptsBrowser() {
  const [catalog, setCatalog] = useState<PromptCatalogResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [layer, setLayer] = useState(ALL_LAYERS)
  const [selectedGroup, setSelectedGroup] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetchPromptCatalog()
      setCatalog(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载提示词目录失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const layers = useMemo(() => {
    if (!catalog) return []
    return [...new Set(catalog.groups.map((group) => group.layer))]
  }, [catalog])

  const filtered = useMemo(() => {
    if (!catalog) return []
    const query = search.trim().toLowerCase()
    const matchesText = (...values: string[]) =>
      !query || values.some((value) => value.toLowerCase().includes(query))

    return catalog.groups
      .filter((group) => layer === ALL_LAYERS || group.layer === layer)
      .map((group) => {
        const groupMatched = matchesText(group.group, group.file, group.title, group.layer)
        const templates = groupMatched
          ? group.templates
          : group.templates.filter((tpl) =>
              matchesText(
                tpl.id,
                tpl.key,
                tpl.body,
                ...tpl.params,
                ...tpl.callers.map((c) => `${c.file}:${c.line}`),
              ),
            )
        return { group, templates }
      })
      .filter((item) => item.templates.length > 0)
  }, [catalog, layer, search])

  const active = filtered.find((item) => item.group.group === selectedGroup) ?? filtered[0] ?? null
  const matchedTemplateCount = filtered.reduce((sum, item) => sum + item.templates.length, 0)

  return (
    <section className="catalog-page">
      <header className="settings-head">
        <div>
          <h1>提示词</h1>
          <p className="catalog-subtitle">
            只读查阅发往模型的全部 YAML 模板、占位符变量与代码调用方，仓库文件为唯一真相源。
          </p>
        </div>
      </header>

      {loading ? (
        <div className="catalog-skeleton">
          <Skeleton className="h-[38px] w-full" />
          <div className="catalog-layout">
            <Skeleton className="h-[320px]" />
            <Skeleton className="h-[460px]" />
          </div>
        </div>
      ) : error ? (
        <div className="settings-empty" role="alert">
          <h4>无法读取提示词目录</h4>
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
                aria-label="搜索提示词"
                placeholder="搜索文件名、模板 ID、{{参数}}、调用方或正文…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <Select value={layer} onValueChange={setLayer}>
              <SelectTrigger className="w-[168px]" aria-label="按层级筛选">
                <SelectValue placeholder="全部层级" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_LAYERS}>全部层级</SelectItem>
                {layers.map((item) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <small className="catalog-count" aria-live="polite">
              {filtered.length} 个文件 · {matchedTemplateCount} 条模板
            </small>
          </div>

          {active ? (
            <div className="catalog-layout">
              <nav className="catalog-list" aria-label="提示词文件列表">
                {filtered.map(({ group, templates }) => {
                  const isCurrent = active.group.group === group.group
                  return (
                    <button
                      key={group.group}
                      type="button"
                      className={isCurrent ? 'catalog-list-item on' : 'catalog-list-item'}
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => setSelectedGroup(group.group)}
                    >
                      <span className="catalog-list-ico" aria-hidden="true">
                        <FileText className="size-4" />
                      </span>
                      <span className="catalog-list-text">
                        <strong>{group.title}</strong>
                        <code>
                          {group.group}.yaml · {templates.length} 条
                        </code>
                      </span>
                    </button>
                  )
                })}
              </nav>
              <PromptGroupInspector key={active.group.group} group={active.group} templates={active.templates} />
            </div>
          ) : (
            <div className="settings-empty">
              <Search className="mx-auto size-5" aria-hidden="true" />
              <h4>没有匹配的提示词模板</h4>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => {
                  setSearch('')
                  setLayer(ALL_LAYERS)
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
