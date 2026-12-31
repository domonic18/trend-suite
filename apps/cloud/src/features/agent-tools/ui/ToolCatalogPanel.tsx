'use client'

import { useState } from 'react'
import { Wrench } from 'lucide-react'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { fetchToolCatalog } from '../api'
import { filterTools, toolKey } from '../tool-filter'
import { ToolInspector, ToolOpIcon } from './ToolInspector'
import { AsyncBoundary, EmptyState } from '@/components/kit/feedback'
import { FilterSelect } from '@/components/kit/filter-select'
import { ListPanel, ListPanelItem, MasterDetail } from '@/components/kit/list-panel'
import { PageHeader } from '@/components/kit/page-header'
import { SearchInput, Toolbar, ToolbarCount, ToolbarSpacer } from '@/components/kit/toolbar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

/** 运营控制台 · 工具接口：只读查阅 Agent 各车道工具的真实 Schema（主从分栏）。 */
export function ToolCatalogPanel() {
  const resource = useAsyncResource(fetchToolCatalog, [], { errorMessage: '加载工具目录失败' })
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState('all')
  const [selectedKey, setSelectedKey] = useState('')

  const filtered = filterTools(resource.data?.items ?? [], { group, query: search })
  const active = filtered.find((item) => toolKey(item) === selectedKey) ?? filtered[0] ?? null
  const hasFilter = search.trim() !== '' || group !== 'all'

  function resetFilters() {
    setSearch('')
    setGroup('all')
  }

  return (
    <section className="pb-8">
      <PageHeader
        title="工具接口"
        description="只读查阅 Agent 各车道内置工具与已启用外部 MCP 工具的真实 JSON Schema、参数说明与模型侧描述。"
      />

      <AsyncBoundary
        loading={resource.loading}
        error={resource.data ? null : resource.error}
        onRetry={resource.reload}
        errorTitle="无法读取工具接口目录"
        skeleton={
          <div className="grid gap-3.5">
            <Skeleton className="h-9 w-full" />
            <div className="grid gap-4 lg:grid-cols-[272px_minmax(0,1fr)]">
              <Skeleton className="h-[360px] rounded-xl" />
              <Skeleton className="h-[460px] rounded-xl" />
            </div>
          </div>
        }
      >
        <Toolbar>
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="搜索工具名、中文工序名、参数字段或说明…"
            ariaLabel="搜索工具接口"
            className="sm:w-96"
          />
          <FilterSelect
            value={group === 'all' ? undefined : group}
            onChange={(next) => setGroup(next ?? 'all')}
            options={(resource.data?.groups ?? []).map((item) => ({ value: item, label: item }))}
            allLabel="全部分组"
            ariaLabel="按车道分组筛选"
            className="w-[196px]"
          />
          <ToolbarSpacer />
          <ToolbarCount aria-live="polite">{filtered.length} 个工具</ToolbarCount>
        </Toolbar>

        {active ? (
          <MasterDetail
            list={
              <ListPanel ariaLabel="工具接口列表">
                {filtered.map((item) => {
                  const key = toolKey(item)
                  return (
                    <ListPanelItem
                      key={key}
                      active={toolKey(active) === key}
                      onSelect={() => setSelectedKey(key)}
                      icon={<ToolOpIcon item={item} />}
                    >
                      <strong className="truncate text-[13.5px] font-semibold text-ink">{item.label}</strong>
                      <code className="truncate font-mono text-[11px] text-mut">{item.name}</code>
                    </ListPanelItem>
                  )
                })}
              </ListPanel>
            }
          >
            <ToolInspector key={toolKey(active)} item={active} />
          </MasterDetail>
        ) : (
          <EmptyState
            icon={Wrench}
            title="没有匹配的工具接口"
            description="换个关键词，或清除分组筛选再试。"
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
