'use client'

import type { UsageBreakdownRowView } from '@trend-suite/contracts'
import { formatCompact, formatMs, formatNum, formatPct } from '@/features/lib/format'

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
    <section className="obs-card">
      <div className="obs-card-head">
        <div className="obs-card-title">
          <h3>{title}</h3>
          <small>{rows.length} 项</small>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="obs-inline-empty">{emptyText}</div>
      ) : (
        <ul className="obs-breakdown-list">
          {rows.map((row) => {
            const widthPct = maxTokens > 0 ? (row.totalTokens / maxTokens) * 100 : 0
            const share = sumTokens > 0 ? formatPct(row.totalTokens, sumTokens) : '0%'
            const isSelected = activeKey === row.key
            const content = (
              <>
                <div className="obs-breakdown-top">
                  <span className="obs-breakdown-name">
                    <strong>{row.label}</strong>
                    {row.label !== row.key ? <code>{row.key}</code> : null}
                  </span>
                  <span className="obs-breakdown-val">
                    <b>{formatNum(row.totalTokens)}</b>
                    <small>{share}</small>
                  </span>
                </div>
                <div className="obs-bar-track" aria-hidden="true">
                  <div className="obs-bar-fill" style={{ width: `${Math.max(widthPct, row.totalTokens > 0 ? 2 : 0)}%` }} />
                </div>
                <div className="obs-breakdown-meta">
                  <span>调用 {formatNum(row.calls)} 次</span>
                  {row.failedCalls > 0 ? (
                    <span className="obs-err-text">
                      失败 {formatNum(row.failedCalls)}（{formatPct(row.failedCalls, row.calls)}）
                    </span>
                  ) : null}
                  <span>输入 {formatCompact(row.tokensIn)} / 输出 {formatCompact(row.tokensOut)}</span>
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
                    className={isSelected ? 'obs-breakdown-row is-clickable is-selected' : 'obs-breakdown-row is-clickable'}
                    aria-pressed={isSelected}
                    onClick={() => onSelect(row.key)}
                  >
                    {content}
                  </button>
                ) : (
                  <div className="obs-breakdown-row">{content}</div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
