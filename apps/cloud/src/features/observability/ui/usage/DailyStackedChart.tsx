'use client'

import { useMemo, useState } from 'react'
import type { UsageDailyBucketView } from '@trend-suite/contracts'
import { formatCompact, formatNum } from '@/features/lib/format'
import { SectionCard } from '@/components/kit/section-card'
import { cn } from '@/lib/utils'

/** 每日 Token 消耗趋势（堆叠柱）：悬停/聚焦看单日精确拆解。 */
export function DailyStackedChart({ daily }: { daily: UsageDailyBucketView[] }) {
  const [hovered, setHovered] = useState<UsageDailyBucketView | null>(null)

  const maxTokens = useMemo(
    () => daily.reduce((max, item) => Math.max(max, item.tokensIn + item.tokensOut), 0),
    [daily],
  )
  const totalTokens = useMemo(
    () => daily.reduce((sum, item) => sum + item.tokensIn + item.tokensOut, 0),
    [daily],
  )

  const tickStep = daily.length <= 10 ? 1 : daily.length <= 35 ? 5 : 14

  return (
    <SectionCard
      title="每日 Token 消耗趋势"
      description={`按 Asia/Shanghai 自然日统计（共 ${daily.length} 天）`}
      actions={
        <div className="flex items-center gap-3.5 text-xs text-mut" aria-hidden="true">
          <span className="inline-flex items-center gap-1.5">
            <i className="inline-block size-2.5 rounded-[3px] bg-pri" />
            输入 Token
          </span>
          <span className="inline-flex items-center gap-1.5">
            <i className="inline-block size-2.5 rounded-[3px] bg-success" />
            输出 Token
          </span>
        </div>
      }
    >
      <div
        aria-live="polite"
        className="mb-3 flex min-h-7 flex-wrap items-center gap-x-3.5 gap-y-1 rounded-lg border border-line bg-soft px-2.5 py-1 text-xs tabular-nums text-ink"
      >
        {hovered ? (
          <>
            <strong className="font-mono">{hovered.date}</strong>
            <span>调用 {formatNum(hovered.calls)} 次</span>
            {hovered.failedCalls > 0 ? (
              <span className="text-destructive">失败 {formatNum(hovered.failedCalls)}</span>
            ) : null}
            <span>总计 {formatNum(hovered.tokensIn + hovered.tokensOut)}</span>
            <span>输入 {formatNum(hovered.tokensIn)}</span>
            <span>输出 {formatNum(hovered.tokensOut)}</span>
            {hovered.tokensCached > 0 ? <span>缓存命中 {formatNum(hovered.tokensCached)}</span> : null}
            {hovered.tokensReasoning > 0 ? <span>思考 {formatNum(hovered.tokensReasoning)}</span> : null}
          </>
        ) : (
          <span className="text-faint">悬停或聚焦柱体查看单日精确拆解</span>
        )}
      </div>

      {totalTokens === 0 ? (
        <p className="m-0 rounded-lg border border-dashed border-line px-4 py-11 text-center text-[13px] text-mut">
          所选区间内暂无 Token 消耗记录
        </p>
      ) : (
        <div className="grid grid-cols-[44px_minmax(0,1fr)] items-stretch gap-2" onMouseLeave={() => setHovered(null)}>
          <div
            className="flex flex-col items-end justify-between pb-[22px] font-mono text-[10.5px] text-faint"
            aria-hidden="true"
          >
            <span>{formatCompact(maxTokens)}</span>
            <span>{formatCompact(Math.round(maxTokens / 2))}</span>
            <span>0</span>
          </div>
          <div className="relative min-w-0">
            <div
              className="pointer-events-none absolute inset-x-0 top-0 bottom-[22px] flex flex-col justify-between"
              aria-hidden="true"
            >
              <span className="block w-full border-t border-dashed border-line" />
              <span className="block w-full border-t border-dashed border-line" />
              <span className="block w-full border-t border-line" />
            </div>
            <div className="relative flex h-44 items-stretch gap-[3px]" role="list">
              {daily.map((day) => {
                const dayTotal = day.tokensIn + day.tokensOut
                const inPct = maxTokens > 0 ? (day.tokensIn / maxTokens) * 100 : 0
                const outPct = maxTokens > 0 ? (day.tokensOut / maxTokens) * 100 : 0
                const active = hovered?.date === day.date
                return (
                  <button
                    key={day.date}
                    type="button"
                    role="listitem"
                    aria-label={`${day.date}：调用 ${day.calls} 次，输入 ${day.tokensIn}，输出 ${day.tokensOut}`}
                    onMouseEnter={() => setHovered(day)}
                    onFocus={() => setHovered(day)}
                    className={cn(
                      'flex h-full min-w-[4px] flex-1 cursor-pointer items-end justify-center rounded-t px-px transition-colors outline-none',
                      active ? 'bg-pri-soft' : 'hover:bg-pri-soft focus-visible:bg-pri-soft',
                    )}
                  >
                    <span className="flex h-full w-full max-w-6 flex-col justify-end gap-px">
                      {dayTotal > 0 ? (
                        <>
                          {day.tokensOut > 0 ? (
                            <span className="w-full rounded-[2px] bg-success" style={{ height: `${Math.max(outPct, 1.5)}%` }} />
                          ) : null}
                          {day.tokensIn > 0 ? (
                            <span className="w-full rounded-[2px] bg-pri" style={{ height: `${Math.max(inPct, 1.5)}%` }} />
                          ) : null}
                        </>
                      ) : null}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="flex h-[22px] items-end gap-[3px] pt-1" aria-hidden="true">
              {daily.map((day, idx) => {
                const show = idx === 0 || idx === daily.length - 1 || idx % tickStep === 0
                return (
                  <span
                    key={day.date}
                    className={cn(
                      'min-w-0 flex-1 text-center font-mono text-[10px] whitespace-nowrap text-faint',
                      !show && 'invisible',
                    )}
                  >
                    {day.date.slice(5)}
                  </span>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </SectionCard>
  )
}
