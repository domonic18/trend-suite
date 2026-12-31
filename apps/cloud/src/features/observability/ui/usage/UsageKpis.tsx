'use client'

import { Activity, BarChart3, Clock, Gauge } from 'lucide-react'
import type { UsageSummaryView } from '@trend-suite/contracts'
import { formatMs, formatNum, formatPct } from '@/features/lib/format'
import { budgetPercent, budgetTone } from './usage-query'
import { StatCard } from '@/components/kit/section-card'
import { cn } from '@/lib/utils'

const BUDGET_FILL = { ok: 'bg-pri', warn: 'bg-warn', err: 'bg-destructive' } as const

/** 运行统计 · 四个概览指标（总 Token / 调用与成功率 / 延迟与多模态 / 当日预算）。 */
export function UsageKpis({ summary }: { summary: UsageSummaryView }) {
  const tone = budgetTone(summary)
  const percent = budgetPercent(summary)

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard label="总 Token 消耗" icon={BarChart3} value={formatNum(summary.totalTokens)}>
        <p className="m-0 text-xs leading-relaxed tabular-nums text-mut">
          输入 {formatNum(summary.tokensIn)} · 输出 {formatNum(summary.tokensOut)}
        </p>
        <p className="m-0 text-xs leading-relaxed tabular-nums text-mut">
          缓存命中 {formatNum(summary.tokensCached)} · 思考 {formatNum(summary.tokensReasoning)}
        </p>
      </StatCard>

      <StatCard label="调用次数与成功率" icon={Activity} value={formatNum(summary.totalCalls)}>
        <p className="m-0 text-xs leading-relaxed tabular-nums text-mut">
          成功率 {formatPct(summary.succeededCalls, summary.totalCalls)}（成功 {formatNum(summary.succeededCalls)}）
        </p>
        <p className="m-0 text-xs leading-relaxed tabular-nums text-mut">
          {summary.failedCalls > 0 ? (
            <span className="text-destructive">失败 {formatNum(summary.failedCalls)} 次</span>
          ) : (
            '无失败记录'
          )}
        </p>
      </StatCard>

      <StatCard label="响应延迟与多模态" icon={Clock} value={formatMs(summary.p50LatencyMs)} unit="P50">
        <p className="m-0 text-xs leading-relaxed tabular-nums text-mut">P95 延迟 {formatMs(summary.p95LatencyMs)}</p>
        <p className="m-0 text-xs leading-relaxed tabular-nums text-mut">
          图片 {formatNum(summary.imageCount)} 张 · ASR {formatNum(summary.asrCalls)} 次
        </p>
      </StatCard>

      <StatCard
        label="当日生产预算"
        icon={Gauge}
        value={summary.dailyBudgetTokens ? `${percent}%` : '未设上限'}
        tone={tone === 'err' ? 'danger' : tone === 'warn' ? 'warn' : summary.dailyBudgetTokens ? undefined : 'muted'}
      >
        {summary.dailyBudgetTokens ? (
          <>
            <div className="my-0.5 h-1.5 overflow-hidden rounded-full border border-line bg-soft" aria-hidden="true">
              <div
                className={cn('h-full rounded-full transition-[width] duration-200', tone ? BUDGET_FILL[tone] : 'bg-pri')}
                style={{ width: `${percent ?? 0}%` }}
              />
            </div>
            <p className="m-0 text-xs leading-relaxed tabular-nums text-mut">
              {formatNum(summary.todayUsedTokens)} / {formatNum(summary.dailyBudgetTokens)} Token
            </p>
          </>
        ) : (
          <>
            <p className="m-0 text-xs leading-relaxed tabular-nums text-mut">
              今日生产已用 {formatNum(summary.todayUsedTokens)} Token
            </p>
            <p className="m-0 text-xs leading-relaxed tabular-nums text-mut">通过 AI_TOKEN_BUDGET_DAILY 配置</p>
          </>
        )}
      </StatCard>
    </div>
  )
}
