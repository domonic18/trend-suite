'use client'

import type { UsageBreakdownRowView } from '@trend-suite/contracts'
import { formatCompact, formatMs, formatNum, formatPct } from '@/features/lib/format'
import { SectionCard } from '@/components/kit/section-card'
import { cn } from '@/lib/utils'

/** 拆解卡（按模型 / 按任务阶段）：条形占比 + 点击行即筛选。 */
export function BreakdownCard({
  title,
  emptyText,
  rows,
  activeKey,
  onSelect,
}: {
  title: string
  emptyText: string
  rows: UsageBreakdownRowView[]
  activeKey?: string | undefined
  onSelect?: (key: string) => void
}) {
  const sumTokens = rows.reduce((sum, row) => sum + row.totalTokens, 0)
  const maxTokens = rows.reduce((max, row) => Math.max(max, row.totalTokens), 0)

  return (
    <SectionCard title={title} description={`${rows.length} 项`}>
      {rows.length === 0 ? (
        <p className="m-0 rounded-lg border border-dashed border-line px-3 py-6 text-center text-[12.5px] text-mut">
          {emptyText}
        </p>
      ) : (
        <ul className="m-0 grid list-none gap-2 p-0">
          {rows.map((row) => {
            const widthPct = maxTokens > 0 ? (row.totalTokens / maxTokens) * 100 : 0
            const share = sumTokens > 0 ? formatPct(row.totalTokens, sumTokens) : '0%'
            const selected = activeKey === row.key
            const content = (
              <>
                <div className="flex items-baseline justify-between gap-2.5">
                  <span className="flex min-w-0 flex-wrap items-baseline gap-1.5">
                    <strong className="text-[13px] font-semibold break-all text-ink">{row.label}</strong>
                    {row.label !== row.key ? <code className="font-mono text-[11px] text-faint">{row.key}</code> : null}
                  </span>
                  <span className="inline-flex shrink-0 items-baseline gap-1.5 tabular-nums">
                    <b className="text-[13px] font-semibold text-ink">{formatNum(row.totalTokens)}</b>
                    <small className="text-[11.5px] text-mut">{share}</small>
                  </span>
                </div>
                <div className="h-[5px] overflow-hidden rounded-full bg-bg" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-pri"
                    style={{ width: `${Math.max(widthPct, row.totalTokens > 0 ? 2 : 0)}%` }}
                  />
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] tabular-nums text-mut">
                  <span>调用 {formatNum(row.calls)} 次</span>
                  {row.failedCalls > 0 ? (
                    <span className="text-destructive">
                      失败 {formatNum(row.failedCalls)}（{formatPct(row.failedCalls, row.calls)}）
                    </span>
                  ) : null}
                  <span>
                    输入 {formatCompact(row.tokensIn)} / 输出 {formatCompact(row.tokensOut)}
                  </span>
                  {row.tokensCached > 0 ? <span>缓存 {formatCompact(row.tokensCached)}</span> : null}
                  {row.avgLatencyMs !== null ? <span>均耗时 {formatMs(row.avgLatencyMs)}</span> : null}
                </div>
              </>
            )

            return (
              <li key={row.key}>
                {onSelect ? (
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onSelect(row.key)}
                    className={cn(
                      'grid w-full cursor-pointer gap-1.5 rounded-lg border px-3 py-2.5 text-left text-ink transition-colors',
                      selected ? 'border-pri bg-pri-soft' : 'border-line bg-soft hover:border-pri',
                    )}
                  >
                    {content}
                  </button>
                ) : (
                  <div className="grid gap-1.5 rounded-lg border border-line bg-soft px-3 py-2.5">{content}</div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </SectionCard>
  )
}
