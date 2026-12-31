'use client'

import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import type { UsageBreakdownRowView, UsageCourseRowView } from '@trend-suite/contracts'
import { formatNum, formatPct } from '@/features/lib/format'
import { routes } from '@/lib/routes'
import { DataTable, type DataColumn } from '@/components/kit/data-table'
import { SectionCard } from '@/components/kit/section-card'
import { StatusBadge } from '@/components/kit/status-badge'
import { cn } from '@/lib/utils'

const mono = 'font-mono tabular-nums'

/** 按调用来源拆解：点来源即筛选（再点取消）。 */
export function UsageSourceGrid({
  rows,
  totalTokens,
  activeKey,
  onSelect,
}: {
  rows: UsageBreakdownRowView[]
  totalTokens: number
  activeKey: string | undefined
  onSelect: (key: string) => void
}) {
  return (
    <SectionCard title="按调用来源拆解" description="点击来源可快速筛选">
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((row) => {
          const selected = activeKey === row.key
          return (
            <button
              key={row.key}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(row.key)}
              className={cn(
                'grid cursor-pointer gap-0.5 rounded-lg border px-3 py-2.5 text-left text-ink transition-colors',
                selected ? 'border-pri bg-pri-soft' : 'border-line bg-soft hover:border-pri',
              )}
            >
              <span className="flex items-baseline justify-between gap-2">
                <strong className="text-[13px] font-semibold">{row.label}</strong>
                <small className="text-[11.5px] text-mut">{formatPct(row.totalTokens, totalTokens)}</small>
              </span>
              <span className="text-[15px] font-semibold tabular-nums">{formatNum(row.totalTokens)} Token</span>
              <span className="text-[11.5px] text-mut">
                {formatNum(row.calls)} 次调用
                {row.failedCalls > 0 ? ` · 失败 ${row.failedCalls}` : ''}
              </span>
            </button>
          )
        })}
      </div>
    </SectionCard>
  )
}

/** 按课程消耗排行：点课程名即聚焦该课统计（再点取消）。 */
export function UsageCourseTable({
  rows,
  activeCourseId,
  onSelect,
}: {
  rows: UsageCourseRowView[]
  activeCourseId: string | undefined
  onSelect: (courseId: string) => void
}) {
  const columns: DataColumn<UsageCourseRowView>[] = [
    {
      key: 'course',
      header: '课程',
      cell: (row) => {
        const selected = activeCourseId === row.courseId
        return (
          <button
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(row.courseId)}
            className="inline-flex cursor-pointer items-center gap-1.5 text-left text-[13.5px] font-medium text-pri hover:underline"
          >
            <span className={cn(selected && 'font-semibold')}>{row.courseTitle}</span>
            {selected ? (
              <StatusBadge tone="info" dot={false}>
                已筛选
              </StatusBadge>
            ) : null}
          </button>
        )
      },
    },
    { key: 'calls', header: '调用次数', align: 'right', className: mono, cell: (row) => formatNum(row.calls) },
    { key: 'tokensIn', header: '输入 Token', align: 'right', className: mono, cell: (row) => formatNum(row.tokensIn) },
    { key: 'tokensOut', header: '输出 Token', align: 'right', className: mono, cell: (row) => formatNum(row.tokensOut) },
    {
      key: 'total',
      header: '总 Token',
      align: 'right',
      className: `${mono} font-semibold`,
      cell: (row) => formatNum(row.totalTokens),
    },
    {
      key: 'failed',
      header: '失败',
      align: 'right',
      className: mono,
      cell: (row) => (row.failedCalls > 0 ? <span className="text-destructive">{formatNum(row.failedCalls)}</span> : '0'),
    },
    {
      key: 'runs',
      header: '运行诊断',
      align: 'right',
      cell: (row) => (
        <Link
          href={`${routes.opsRuns}?courseId=${encodeURIComponent(row.courseId)}`}
          className="inline-flex items-center gap-1 text-xs font-medium text-pri no-underline hover:underline"
        >
          查看运行
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </Link>
      ),
    },
  ]

  return (
    <SectionCard title="按课程消耗排行" description="点击课程名称可聚焦该课统计">
      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(row) => row.courseId}
        empty={
          <p className="m-0 rounded-lg border border-dashed border-line px-3 py-6 text-center text-[12.5px] text-mut">
            当前筛选区间内暂无归属到课程的调用
          </p>
        }
      />
    </SectionCard>
  )
}
