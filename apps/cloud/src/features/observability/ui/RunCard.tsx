'use client'

import Link from 'next/link'
import { Activity, AlertTriangle, ArrowRight, Clock, Cpu, Layers, Wrench } from 'lucide-react'
import type { AgentRunSummaryView } from '@trend-suite/contracts'
import { formatNum, formatTime } from '@/features/lib/format'
import { routes } from '@/lib/routes'
import { formatRunDuration, RUN_LANE_LABELS, RUN_STATUS_LABELS, runLaneTone, runStatusTone } from '../run-format'
import { StatusBadge } from '@/components/kit/status-badge'

/** 一次 Agent 运行的摘要卡（整卡链接到轨迹详情）。 */
export function RunCard({ run }: { run: AgentRunSummaryView }) {
  const totalTokens = run.totalTokensIn + run.totalTokensOut
  return (
    <Link
      href={routes.opsRunDetail(run.runId)}
      className="group grid gap-2 rounded-xl border border-line bg-bg p-4 text-ink no-underline transition-colors hover:border-pri hover:bg-soft"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <StatusBadge tone={runStatusTone(run.status)}>{RUN_STATUS_LABELS[run.status]}</StatusBadge>
          <StatusBadge tone={runLaneTone(run.lane)} dot={false}>
            {RUN_LANE_LABELS[run.lane]}
          </StatusBadge>
          <strong className="text-[14.5px] font-semibold text-ink">{run.courseTitle}</strong>
          {run.sectionTitle ? (
            <span className="border-l border-line pl-2 text-[12.5px] text-mut">{run.sectionTitle}</span>
          ) : null}
        </div>
        <span className="shrink-0 font-mono text-xs tabular-nums text-mut">{formatTime(run.startedAt)}</span>
      </div>

      {run.summary ? <p className="m-0 text-[13px] leading-relaxed text-mut">{run.summary}</p> : null}

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line pt-2">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs tabular-nums text-mut">
          <span className="inline-flex items-center gap-1" title="运行总耗时">
            <Clock className="size-3.5" aria-hidden="true" />
            {formatRunDuration(run.durationMs)}
          </span>
          <span className="inline-flex items-center gap-1" title="时间轴步骤数">
            <Layers className="size-3.5" aria-hidden="true" />
            {run.stepCount} 步
          </span>
          <span className="inline-flex items-center gap-1" title="工具调用次数">
            <Wrench className="size-3.5" aria-hidden="true" />
            {run.toolCallCount} 次工具
          </span>
          <span className="inline-flex items-center gap-1" title="模型调用与累计 Token">
            <Cpu className="size-3.5" aria-hidden="true" />
            {run.modelCallCount} 次模型
            {totalTokens > 0 ? ` · ${formatNum(totalTokens)} Token` : ''}
          </span>
          {run.errorCount > 0 ? (
            <span className="inline-flex items-center gap-1 text-destructive" title="异常步骤数">
              <AlertTriangle className="size-3.5" aria-hidden="true" />
              {run.errorCount} 处异常
            </span>
          ) : null}
          <code className="rounded-[6px] border border-line bg-soft px-1.5 font-mono text-[11px] text-faint">
            {run.runId}
          </code>
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-medium text-pri">
          <Activity className="size-3.5" aria-hidden="true" />
          诊断详情
          <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </span>
      </div>
    </Link>
  )
}
