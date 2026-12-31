'use client'

import { useState } from 'react'
import { FileText } from 'lucide-react'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { fetchPromptCatalog } from '../api'
import { filterPromptGroups, promptLayers } from '../prompt-filter'
import { PromptGroupInspector } from './PromptGroupInspector'
import { AsyncBoundary, EmptyState } from '@/components/kit/feedback'
import { FilterSelect } from '@/components/kit/filter-select'
import { ListPanel, ListPanelItem, MasterDetail } from '@/components/kit/list-panel'
import { PageHeader } from '@/components/kit/page-header'
import { SearchInput, Toolbar, ToolbarCount, ToolbarSpacer } from '@/components/kit/toolbar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

/** 运营控制台 · 提示词：只读查阅 YAML 模板目录（主从分栏）。 */
export function PromptsBrowser() {
  const resource = useAsyncResource(fetchPromptCatalog, [], { errorMessage: '加载提示词目录失败' })
  const [search, setSearch] = useState('')
  const [layer, setLayer] = useState('all')
  const [selectedGroup, setSelectedGroup] = useState('')

  const filtered = filterPromptGroups(resource.data, { layer, query: search })
  const active = filtered.find((item) => item.group.group === selectedGroup) ?? filtered[0] ?? null
  const matchedTemplateCount = filtered.reduce((sum, item) => sum + item.templates.length, 0)
  const hasFilter = search.trim() !== '' || layer !== 'all'

  function resetFilters() {
    setSearch('')
    setLayer('all')
  }

  return (
    <section className="pb-8">
      <PageHeader
        title="提示词"
        description="只读查阅发往模型的全部 YAML 模板、占位符变量与代码调用方，仓库文件为唯一真相源。"
      />

      <AsyncBoundary
        loading={resource.loading}
        error={resource.data ? null : resource.error}
        onRetry={resource.reload}
        errorTitle="无法读取提示词目录"
        skeleton={
          <div className="grid gap-3.5">
            <Skeleton className="h-9 w-full" />
            <div className="grid gap-4 lg:grid-cols-[272px_minmax(0,1fr)]">
              <Skeleton className="h-[320px] rounded-xl" />
              <Skeleton className="h-[460px] rounded-xl" />
            </div>
          </div>
        }
      >
        <Toolbar>
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="搜索文件名、模板 ID、{{参数}}、调用方或正文…"
            ariaLabel="搜索提示词"
            className="sm:w-96"
          />
          <FilterSelect
            value={layer === 'all' ? undefined : layer}
            onChange={(next) => setLayer(next ?? 'all')}
            options={promptLayers(resource.data).map((item) => ({ value: item, label: item }))}
            allLabel="全部层级"
            ariaLabel="按层级筛选"
            className="w-[168px]"
          />
          <ToolbarSpacer />
          <ToolbarCount aria-live="polite">
            {filtered.length} 个文件 · {matchedTemplateCount} 条模板
          </ToolbarCount>
        </Toolbar>

        {active ? (
          <MasterDetail
            list={
              <ListPanel ariaLabel="提示词文件列表">
                {filtered.map(({ group, templates }) => (
                  <ListPanelItem
                    key={group.group}
                    active={active.group.group === group.group}
                    onSelect={() => setSelectedGroup(group.group)}
                    icon={<FileText className="size-4" />}
                  >
                    <strong className="truncate text-[13.5px] font-semibold text-ink">{group.title}</strong>
                    <code className="truncate font-mono text-[11px] text-mut">
                      {group.group}.yaml · {templates.length} 条
                    </code>
                  </ListPanelItem>
                ))}
              </ListPanel>
            }
          >
            <PromptGroupInspector key={active.group.group} group={active.group} templates={active.templates} />
          </MasterDetail>
        ) : (
          <EmptyState
            icon={FileText}
            title="没有匹配的提示词模板"
            description="换个关键词，或清除层级筛选再试。"
            action={
              hasFilter ? (
                <Button variant="outline" size="sm" onClick={resetFilters}>
                  清除筛选
                </Button>
              ) : null
            }
          />
        )}
      </AsyncBoundary>
    </section>
  )
}
