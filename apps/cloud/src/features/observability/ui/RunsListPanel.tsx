'use client'

import { useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { FilterX, RefreshCw } from 'lucide-react'
import { agentRunLanes, agentRunStatuses, type AgentRunLane, type AgentRunStatus } from '@trend-suite/contracts'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { fetchAgentRuns } from '../api'
import { parseLane, parseStatus, RUN_LANE_LABELS, RUN_STATUS_LABELS } from '../run-format'
import { RunCard } from './RunCard'
import { AsyncBoundary, EmptyState } from '@/components/kit/feedback'
import { FilterSelect } from '@/components/kit/filter-select'
import { PageHeader } from '@/components/kit/page-header'
import { Toolbar, ToolbarCount, ToolbarSpacer } from '@/components/kit/toolbar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

const PAGE_LIMIT = 30

type Filters = {
  courseId?: string | undefined
  lane?: AgentRunLane | undefined
  status?: AgentRunStatus | undefined
}

/** 运营控制台 · 运行记录：按轮次聚合的 Agent 运行列表（游标分页）。 */
export function RunsListPanel({ isProducer = false }: { isProducer?: boolean }) {
  const searchParams = useSearchParams()
  const [filters, setFilters] = useState<Filters>(() => ({
    courseId: searchParams.get('courseId') || undefined,
    lane: parseLane(searchParams.get('lane')),
    status: parseStatus(searchParams.get('status')),
  }))
  const resource = useAsyncResource(
    () => fetchAgentRuns({ ...filters, limit: PAGE_LIMIT }),
    [filters.courseId, filters.lane, filters.status],
    { errorMessage: '加载运行记录失败' },
  )
  const action = usePendingAction()

  const items = resource.data?.items ?? []
  const courses = resource.data?.courses ?? []
  const nextCursor = resource.data?.nextCursor ?? null
  const hasFilter = Boolean(filters.courseId || filters.lane || filters.status)

  function patch(next: Filters) {
    setFilters((prev) => ({ ...prev, ...next }))
  }

  function loadMore() {
    if (!nextCursor) return
    void action.run('more', async () => {
      const res = await fetchAgentRuns({ ...filters, cursor: nextCursor, limit: PAGE_LIMIT })
      resource.setData((prev) =>
        prev ? { ...prev, items: [...prev.items, ...res.items], nextCursor: res.nextCursor } : prev,
      )
    })
  }

  return (
    <section className="pb-9">
      <PageHeader
        title="运行记录"
        description="按运行轮次聚合方案对话、制作对话与逐节生产过程，点进任意记录查看时间轴、模型 Token 与脱敏工具回执。"
        actions={
          <>
            {isProducer ? <Badge variant="secondary">仅查看本人课程</Badge> : null}
            <Button variant="outline" onClick={resource.reload} disabled={resource.loading || resource.refreshing}>
              <RefreshCw className={resource.refreshing ? 'size-4 animate-spin' : 'size-4'} aria-hidden="true" />
              刷新
            </Button>
          </>
        }
      />

      <Toolbar>
        <FilterSelect
          value={filters.courseId}
          onChange={(courseId) => patch({ courseId })}
          options={courses.map((course) => ({ value: course.courseId, label: course.courseTitle }))}
          allLabel="全部课程"
          ariaLabel="按课程筛选"
          className="w-[190px]"
        />
        <FilterSelect
          value={filters.lane}
          onChange={(lane) => patch({ lane })}
          options={agentRunLanes.map((lane) => ({ value: lane, label: RUN_LANE_LABELS[lane] }))}
          allLabel="全部车道"
          ariaLabel="按车道筛选"
          className="w-[140px]"
        />
        <FilterSelect
          value={filters.status}
          onChange={(status) => patch({ status })}
          options={agentRunStatuses.map((status) => ({ value: status, label: RUN_STATUS_LABELS[status] }))}
          allLabel="全部状态"
          ariaLabel="按状态筛选"
          className="w-[132px]"
        />
        {hasFilter ? (
          <Button variant="ghost" size="sm" onClick={() => setFilters({})}>
            <FilterX className="size-3.5" aria-hidden="true" />
            重置筛选
          </Button>
        ) : null}
        <ToolbarSpacer />
        <ToolbarCount>已加载 {items.length} 次运行</ToolbarCount>
      </Toolbar>

      {action.error ? (
        <p role="alert" className="mb-3 rounded-md border border-destructive bg-danger-soft px-3 py-2 text-[12.5px] text-destructive">
          {action.error}
        </p>
      ) : null}
      {resource.error && resource.data ? (
        <p role="alert" className="mb-3 rounded-md border border-destructive bg-danger-soft px-3 py-2 text-[12.5px] text-destructive">
          刷新失败：{resource.error}
        </p>
      ) : null}

      <AsyncBoundary
        loading={resource.loading}
        error={resource.data ? null : resource.error}
        onRetry={resource.reload}
        errorTitle="无法读取运行记录"
        skeleton={
          <div className="grid gap-2.5">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-[108px] rounded-xl" />
            ))}
          </div>
        }
      >
        {items.length === 0 ? (
          <EmptyState
            title={hasFilter ? '没有匹配的运行记录' : '还没有运行记录'}
            description={
              hasFilter
                ? '当前筛选条件下没有匹配的 Agent 运行记录，可放宽筛选条件重试。'
                : '在课程工作台发起一次对话或逐节生产后，记录会自动出现在这里。'
            }
            action={
              hasFilter ? (
                <Button variant="outline" size="sm" onClick={() => setFilters({})}>
                  重置筛选
                </Button>
              ) : null
            }
          />
        ) : (
          <div className={resource.refreshing ? 'grid gap-2.5 opacity-70 transition-opacity' : 'grid gap-2.5'}>
            {items.map((run) => (
              <RunCard key={run.runId} run={run} />
            ))}
            {nextCursor ? (
              <div className="flex justify-center pt-1">
                <Button variant="outline" size="sm" disabled={action.isPending('more')} onClick={loadMore}>
                  {action.isPending('more') ? '加载中…' : '加载更多运行记录'}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </AsyncBoundary>
    </section>
  )
}
