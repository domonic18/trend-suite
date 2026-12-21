'use client'

import { useMemo, useState } from 'react'
import type { UsageDailyBucketView } from '@trend-suite/contracts'
import { formatCompact, formatNum } from '@/features/lib/format'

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
    <section className="obs-card" aria-label="每日 Token 消耗趋势">
      <div className="obs-card-head">
        <div className="obs-card-title">
          <h3>每日 Token 消耗趋势</h3>
          <small>按 Asia/Shanghai 自然日统计（共 {daily.length} 天）</small>
        </div>
        <div className="obs-legend" aria-hidden="true">
          <span className="obs-legend-item">
            <i className="obs-swatch is-in" />
            输入 Token
          </span>
          <span className="obs-legend-item">
            <i className="obs-swatch is-out" />
            输出 Token
          </span>
        </div>
      </div>

      <div className="obs-chart-inspect" aria-live="polite">
        {hovered ? (
          <>
            <strong className="obs-mono">{hovered.date}</strong>
            <span>调用 {formatNum(hovered.calls)} 次</span>
            {hovered.failedCalls > 0 ? (
              <span className="obs-err-text">失败 {formatNum(hovered.failedCalls)}</span>
            ) : null}
            <span>总计 {formatNum(hovered.tokensIn + hovered.tokensOut)}</span>
            <span>输入 {formatNum(hovered.tokensIn)}</span>
            <span>输出 {formatNum(hovered.tokensOut)}</span>
            {hovered.tokensCached > 0 ? <span>缓存命中 {formatNum(hovered.tokensCached)}</span> : null}
            {hovered.tokensReasoning > 0 ? <span>思考 {formatNum(hovered.tokensReasoning)}</span> : null}
          </>
        ) : (
          <span className="obs-inspect-hint">悬停或聚焦柱体查看单日精确拆解</span>
        )}
      </div>

      {totalTokens === 0 ? (
        <div className="obs-chart-empty">所选区间内暂无 Token 消耗记录</div>
      ) : (
        <div className="obs-chart-wrap" onMouseLeave={() => setHovered(null)}>
          <div className="obs-chart-yaxis" aria-hidden="true">
            <span>{formatCompact(maxTokens)}</span>
            <span>{formatCompact(Math.round(maxTokens / 2))}</span>
            <span>0</span>
          </div>
          <div className="obs-chart-main">
            <div className="obs-chart-grid" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div className="obs-chart-bars" role="list">
              {daily.map((day) => {
                const dayTotal = day.tokensIn + day.tokensOut
                const inPct = maxTokens > 0 ? (day.tokensIn / maxTokens) * 100 : 0
                const outPct = maxTokens > 0 ? (day.tokensOut / maxTokens) * 100 : 0
                const isActive = hovered?.date === day.date
                return (
                  <button
                    key={day.date}
                    type="button"
                    role="listitem"
                    className={isActive ? 'obs-bar-col is-active' : 'obs-bar-col'}
                    aria-label={`${day.date}：调用 ${day.calls} 次，输入 ${day.tokensIn}，输出 ${day.tokensOut}`}
                    onMouseEnter={() => setHovered(day)}
                    onFocus={() => setHovered(day)}
                  >
                    <span className="obs-bar-stack">
                      {dayTotal > 0 ? (
                        <>
                          {day.tokensOut > 0 ? (
                            <span
                              className="obs-bar-seg is-out"
                              style={{ height: `${Math.max(outPct, 1.5)}%` }}
                            />
                          ) : null}
                          {day.tokensIn > 0 ? (
                            <span
                              className="obs-bar-seg is-in"
                              style={{ height: `${Math.max(inPct, 1.5)}%` }}
                            />
                          ) : null}
                        </>
                      ) : null}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="obs-chart-xaxis" aria-hidden="true">
              {daily.map((day, idx) => {
                const show = idx === 0 || idx === daily.length - 1 || idx % tickStep === 0
                return (
                  <span key={day.date} className={show ? 'obs-xlabel' : 'obs-xlabel is-hidden'}>
                    {show ? day.date.slice(5) : ''}
                  </span>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
