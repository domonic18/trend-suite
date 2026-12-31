'use client'

import { useState } from 'react'
import { Download, FilterX, RefreshCw } from 'lucide-react'
import {
  shanghaiToday,
  USAGE_SOURCE_LABELS,
  usageSources,
  type UsageReportResponse,
  type UsageSummaryView,
} from '@trend-suite/contracts'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { downloadUsageCsv, fetchUsageReport, type UsageQuery } from '../api'
import { BreakdownCard } from './usage/BreakdownCard'
import { DailyStackedChart } from './usage/DailyStackedChart'
import { UsageCourseTable, UsageSourceGrid } from './usage/UsageCourseTable'
import { UsageKpis } from './usage/UsageKpis'
import { UsageLedgerTable } from './usage/UsageLedgerTable'
import {
  activeQuickDays,
  defaultRange,
  hasExtraFilter,
  pageCountOf,
  QUICK_RANGES,
  taskLabelMap,
  USAGE_PAGE_SIZE,
} from './usage/usage-query'
import { DateRangeField } from '@/components/kit/date-range'
import { AsyncBoundary, Notice } from '@/components/kit/feedback'
import { FilterSelect } from '@/components/kit/filter-select'
import { PageHeader } from '@/components/kit/page-header'
import { SectionCard } from '@/components/kit/section-card'
import { SegmentedControl, Toolbar } from '@/components/kit/toolbar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

type StatusFilter = 'running' | 'succeeded' | 'failed'
type SourceFilter = (typeof usageSources)[number]

const QUICK_OPTIONS = QUICK_RANGES.map((item) => ({ value: String(item.days), label: item.label }))
const STATUS_OPTIONS: readonly { value: StatusFilter; label: string }[] = [
  { value: 'succeeded', label: '成功' },
  { value: 'failed', label: '失败' },
  { value: 'running', label: '进行中' },
]
const SOURCE_OPTIONS = usageSources.map((source) => ({ value: source, label: USAGE_SOURCE_LABELS[source] }))

function UsageSkeleton() {
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Skeleton className="h-[118px] rounded-xl" />
        <Skeleton className="h-[118px] rounded-xl" />
        <Skeleton className="h-[118px] rounded-xl" />
        <Skeleton className="h-[118px] rounded-xl" />
      </div>
      <Skeleton className="h-[260px] rounded-xl" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-[240px] rounded-xl" />
        <Skeleton className="h-[240px] rounded-xl" />
      </div>
      <Skeleton className="h-[300px] rounded-xl" />
    </div>
  )
}

/** 运营控制台 · 运行统计：以 AI 调用账本为单一真源的 Token / 延迟 / 预算分析。 */
export function UsageAnalyticsPanel({ isProducer = false }: { isProducer?: boolean }) {
  const [initial] = useState(() => defaultRange(30))
  const [query, setQuery] = useState<UsageQuery>({ ...initial, page: 1, pageSize: USAGE_PAGE_SIZE })
  const resource = useAsyncResource<UsageReportResponse>(
    () => fetchUsageReport(query),
    [query.from, query.to, query.courseId, query.taskKey, query.model, query.source, query.status, query.page],
    { errorMessage: '加载运行统计失败', keepPreviousData: true },
  )
  const action = usePendingAction()

  const report = resource.data
  const summary: UsageSummaryView | null = report?.summary ?? null
  const quickDays = activeQuickDays(query)
  const taskLabels = taskLabelMap(report?.byTask ?? [])
  const exporting = action.isPending('export')

  /** 改任一筛选维度都回到第 1 页（分页本身除外）。 */
  function updateFilter(patch: Partial<UsageQuery>) {
    setQuery((prev) => ({ ...prev, ...patch, page: 1 }))
  }

  function applyQuickDays(days: number) {
    updateFilter(defaultRange(days))
  }

  function resetFilters() {
    setQuery({ ...defaultRange(30), page: 1, pageSize: USAGE_PAGE_SIZE })
  }

  return (
    <section className="pb-9">
      <PageHeader
        title="运行统计"
        description="以 AI 调用账本为单一真源，按时间、课程、任务阶段与模型分析 Token 消耗、响应延迟与当日预算进度。"
        actions={
          <>
            {isProducer ? <Badge variant="secondary">仅统计本人课程</Badge> : null}
            <Button variant="outline" onClick={resource.reload} disabled={resource.loading || resource.refreshing}>
              <RefreshCw className={resource.refreshing ? 'size-4 animate-spin' : 'size-4'} aria-hidden="true" />
              刷新
            </Button>
            <Button
              variant="outline"
              disabled={resource.loading || exporting}
              onClick={() =>
                void action.run('export', () => downloadUsageCsv(query), { errorMessage: '导出失败' })
              }
            >
              <Download className="size-4" aria-hidden="true" />
              {exporting ? '导出中…' : '导出 CSV'}
            </Button>
          </>
        }
      />

      {action.error ? (
        <Notice tone="error" onDismiss={action.clearError}>
          {action.error}
        </Notice>
      ) : null}

      <Toolbar aria-label="统计筛选">
        <SegmentedControl
          options={QUICK_OPTIONS}
          value={quickDays === null ? '' : String(quickDays)}
          onChange={(next) => applyQuickDays(Number(next))}
          ariaLabel="快捷时间区间"
        />
        <DateRangeField
          from={query.from ?? ''}
          to={query.to ?? ''}
          max={shanghaiToday()}
          onChange={(next) => updateFilter({ from: next.from || undefined, to: next.to || undefined })}
        />
        <FilterSelect
          value={query.courseId}
          onChange={(courseId) => updateFilter({ courseId })}
          options={(report?.filters.courses ?? []).map((course) => ({ value: course.courseId, label: course.courseTitle }))}
          allLabel="全部课程"
          ariaLabel="按课程筛选"
          className="w-[176px]"
        />
        <FilterSelect
          value={query.taskKey}
          onChange={(taskKey) => updateFilter({ taskKey })}
          options={(report?.filters.taskKeys ?? []).map((key) => ({ value: key, label: taskLabels.get(key) ?? key }))}
          allLabel="全部任务阶段"
          ariaLabel="按任务阶段筛选"
          className="w-[164px]"
        />
        <FilterSelect
          value={query.model}
          onChange={(model) => updateFilter({ model })}
          options={(report?.filters.models ?? []).map((model) => ({ value: model, label: model }))}
          allLabel="全部模型"
          ariaLabel="按模型筛选"
          className="w-[168px]"
        />
        <FilterSelect<SourceFilter>
          value={query.source}
          onChange={(source) => updateFilter({ source })}
          options={SOURCE_OPTIONS}
          allLabel="全部来源"
          ariaLabel="按来源筛选"
          className="w-[124px]"
        />
        <FilterSelect<StatusFilter>
          value={query.status}
          onChange={(status) => updateFilter({ status })}
          options={STATUS_OPTIONS}
          allLabel="全部状态"
          ariaLabel="按状态筛选"
          className="w-[112px]"
        />
        {hasExtraFilter(query, initial) ? (
          <Button variant="ghost" size="sm" onClick={resetFilters}>
            <FilterX className="size-3.5" aria-hidden="true" />
            重置筛选
          </Button>
        ) : null}
      </Toolbar>

      <AsyncBoundary
        loading={resource.loading}
        error={report ? null : resource.error}
        onRetry={resource.reload}
        errorTitle="无法读取运行统计"
        skeleton={<UsageSkeleton />}
      >
        {report && summary ? (
          <div className={resource.refreshing ? 'grid gap-4 opacity-70 transition-opacity' : 'grid gap-4'}>
            {resource.error ? <Notice tone="error">刷新失败：{resource.error}</Notice> : null}

            <UsageKpis summary={summary} />
            <DailyStackedChart daily={report.daily} />

            <div className="grid items-start gap-4 lg:grid-cols-2">
              <BreakdownCard
                title="按模型消耗占比"
                emptyText="区间内无模型调用"
                rows={report.byModel}
                activeKey={query.model}
                onSelect={(key) => updateFilter({ model: query.model === key || key === '—' ? undefined : key })}
              />
              <BreakdownCard
                title="按任务阶段消耗占比"
                emptyText="区间内无任务调用"
                rows={report.byTask}
                activeKey={query.taskKey}
                onSelect={(key) => updateFilter({ taskKey: query.taskKey === key ? undefined : key })}
              />
            </div>

            {report.bySource.length > 0 ? (
              <UsageSourceGrid
                rows={report.bySource}
                totalTokens={summary.totalTokens}
                activeKey={query.source}
                onSelect={(key) =>
                  updateFilter({ source: query.source === key ? undefined : (key as SourceFilter) })
                }
              />
            ) : null}

            <UsageCourseTable
              rows={report.byCourse}
              activeCourseId={query.courseId}
              onSelect={(courseId) => updateFilter({ courseId: query.courseId === courseId ? undefined : courseId })}
            />

            <SectionCard
              title="调用明细台账"
              description={`共 ${report.total} 条记录，当前第 ${report.page} / ${pageCountOf(report)} 页`}
            >
              <UsageLedgerTable
                items={report.items}
                total={report.total}
                page={report.page}
                pageSize={report.pageSize}
                pageCount={pageCountOf(report)}
                taskLabels={taskLabels}
                disabled={resource.refreshing}
                onPageChange={(page) => setQuery((prev) => ({ ...prev, page }))}
              />
            </SectionCard>
          </div>
        ) : null}
      </AsyncBoundary>
    </section>
  )
}
