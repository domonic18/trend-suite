'use client'

import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { USAGE_SOURCE_LABELS, type UsageCallRowView } from '@trend-suite/contracts'
import { formatMs, formatNum, formatTime } from '@/features/lib/format'
import { routes } from '@/lib/routes'
import { DataTable, type DataColumn } from '@/components/kit/data-table'
import { Pagination } from '@/components/kit/pagination'
import { StatusBadge, type StatusTone } from '@/components/kit/status-badge'

const STATUS_LABELS: Record<UsageCallRowView['status'], string> = {
  succeeded: '成功',
  failed: '失败',
  running: '进行中',
}

const STATUS_TONES: Record<UsageCallRowView['status'], StatusTone> = {
  succeeded: 'success',
  failed: 'danger',
  running: 'warn',
}

const mono = 'font-mono tabular-nums'

/** 调用明细台账（分页）：一行一次模型调用，可直达关联的运行轨迹。 */
export function UsageLedgerTable({
  items,
  total,
  page,
  pageSize,
  pageCount,
  taskLabels,
  onPageChange,
  disabled,
}: {
  items: UsageCallRowView[]
  total: number
  page: number
  pageSize: number
  pageCount: number
  taskLabels: Map<string, string>
  onPageChange: (next: number) => void
  disabled: boolean
}) {
  const columns: DataColumn<UsageCallRowView>[] = [
    {
      key: 'time',
      header: '时间',
      className: `${mono} text-xs text-mut`,
      cell: (item) => formatTime(item.createdAt),
    },
    {
      key: 'course',
      header: '课程 / 来源',
      cell: (item) => (
        <div className="flex flex-col gap-px">
          <span className="text-[13px] text-ink">{item.courseTitle ?? USAGE_SOURCE_LABELS[item.source]}</span>
          <small className="text-[11px] text-mut">
            {USAGE_SOURCE_LABELS[item.source]}
            {item.actorName ? ` · ${item.actorName}` : ''}
          </small>
        </div>
      ),
    },
    {
      key: 'task',
      header: '任务阶段',
      cell: (item) => (
        <div className="flex flex-col gap-px">
          <span className="text-[13px] text-ink">{taskLabels.get(item.taskKey) ?? item.taskKey}</span>
          <code className="font-mono text-[10.5px] text-faint">{item.taskKey}</code>
        </div>
      ),
    },
    {
      key: 'model',
      header: '模型',
      cell: (item) => (
        <div className="flex flex-col gap-px">
          <span className="font-mono text-xs text-ink">{item.model}</span>
          <small className="text-[11px] text-mut">{item.provider}</small>
        </div>
      ),
    },
    {
      key: 'tokens',
      header: '输入 / 输出',
      align: 'right',
      className: `${mono} text-xs`,
      cell: (item) => `${formatNum(item.tokensIn)} / ${formatNum(item.tokensOut)}`,
    },
    {
      key: 'cached',
      header: '缓存 / 思考',
      align: 'right',
      className: `${mono} text-xs text-mut`,
      cell: (item) =>
        item.tokensCached !== null || item.tokensReasoning !== null
          ? `${formatNum(item.tokensCached ?? 0)} / ${formatNum(item.tokensReasoning ?? 0)}`
          : '—',
    },
    {
      key: 'latency',
      header: '耗时',
      align: 'right',
      className: `${mono} text-xs`,
      cell: (item) => formatMs(item.latencyMs),
    },
    {
      key: 'status',
      header: '状态',
      cell: (item) => <StatusBadge tone={STATUS_TONES[item.status]}>{STATUS_LABELS[item.status]}</StatusBadge>,
    },
    {
      key: 'trace',
      header: '运行轨迹',
      align: 'right',
      cell: (item) =>
        item.agentRunId ? (
          <Link
            href={routes.opsRunDetail(item.agentRunId)}
            title={`打开运行轨迹 ${item.agentRunId}`}
            className="inline-flex items-center gap-1 text-xs font-medium text-pri no-underline hover:underline"
          >
            查看轨迹
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        ) : (
          <span className="text-xs text-mut">—</span>
        ),
    },
  ]

  return (
    <DataTable
      rows={items}
      columns={columns}
      getRowKey={(item) => item.id}
      empty={<p className="m-0 rounded-lg border border-dashed border-line px-3 py-6 text-center text-[12.5px] text-mut">没有符合当前筛选条件的调用记录</p>}
      footer={
        <Pagination
          page={page}
          pageCount={pageCount}
          total={total}
          pageSize={pageSize}
          onPageChange={(next) => {
            if (!disabled) onPageChange(next)
          }}
        />
      }
    />
  )
}
