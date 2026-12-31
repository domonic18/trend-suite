'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowLeft, Download, ExternalLink, RefreshCw } from 'lucide-react'
import type { ToolCatalogItemView } from '@trend-suite/contracts'
import { fetchToolCatalog } from '@/features/agent-tools/api'
import { formatNum, formatTime } from '@/features/lib/format'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { usePolling } from '@/features/lib/usePolling'
import { POLL_MS } from '@/lib/polling'
import { routes } from '@/lib/routes'
import { downloadAgentRunJsonl, fetchAgentRunTrace } from '../api'
import { formatRunDuration, isRunLive, RUN_LANE_LABELS, RUN_STATUS_LABELS, runLaneTone, runStatusTone } from '../run-format'
import { countSteps, filterSteps, STEP_FILTERS, type StepFilter } from '../trace-filter'
import { TraceInspector } from './TraceInspector'
import { TraceTimeline } from './TraceTimeline'
import { CopyButton } from '@/components/kit/code-block'
import { EmptyState, ErrorState, Notice } from '@/components/kit/feedback'
import { StatusBadge } from '@/components/kit/status-badge'
import { SearchInput, SegmentedControl, Toolbar, ToolbarCount } from '@/components/kit/toolbar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

async function loadToolMap(): Promise<Map<string, ToolCatalogItemView>> {
  const catalog = await fetchToolCatalog()
  const map = new Map<string, ToolCatalogItemView>()
  for (const item of catalog.items) {
    if (!map.has(item.name)) map.set(item.name, item)
  }
  return map
}

/** 运营控制台 · 运行轨迹：时间轴 + 步骤检查器（运行中每 3 秒自动刷新）。 */
export function RunTraceViewer({ runId }: { runId: string }) {
  const trace = useAsyncResource(() => fetchAgentRunTrace(runId), [runId], { errorMessage: '加载运行详情失败' })
  const tools = useAsyncResource(loadToolMap, [], { errorMessage: '加载工具目录失败' })
  const action = usePendingAction()
  const [filter, setFilter] = useState<StepFilter>('all')
  const [search, setSearch] = useState('')
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null)

  const data = trace.data
  const run = data?.run
  const isLive = run ? isRunLive(run.status) : false
  // live 轮询走 usePolling：切后台自动暂停（与其他面板同一口径），回前台立即对齐一次。
  usePolling(isLive ? trace.reload : () => undefined, isLive ? POLL_MS.active : POLL_MS.idle)

  const steps = data?.steps ?? []
  const counts = countSteps(steps)
  const filteredSteps = filterSteps(steps, filter, search.trim().toLowerCase())
  const activeStep = filteredSteps.find((step) => step.seq === selectedSeq) ?? filteredSteps[0] ?? null
  const activeToolMeta = activeStep?.toolName ? tools.data?.get(activeStep.toolName) : undefined

  const backLink = (
    <Link
      href={run ? `${routes.opsRuns}?courseId=${encodeURIComponent(run.courseId)}` : routes.opsRuns}
      className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-mut no-underline hover:text-pri"
    >
      <ArrowLeft className="size-3.5" aria-hidden="true" />
      返回运行记录
    </Link>
  )

  if (trace.loading) {
    return (
      <section className="grid gap-3.5 pb-9">
        <Skeleton className="h-[132px] rounded-xl" />
        <div className="grid gap-3.5 lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
          <Skeleton className="h-[460px] rounded-xl" />
          <Skeleton className="h-[460px] rounded-xl" />
        </div>
      </section>
    )
  }

  if (!data || !run) {
    return (
      <section className="grid gap-3 pb-9">
        {backLink}
        <ErrorState title="无法读取运行详情" message={trace.error ?? '未找到运行记录'} onRetry={trace.reload} />
      </section>
    )
  }

  const totalTokens = run.totalTokensIn + run.totalTokensOut

  return (
    <section className="grid gap-3.5 pb-9">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {backLink}
        <Link
          href={routes.workbench.course(run.courseId)}
          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-mut no-underline hover:text-pri"
        >
          前往课程工作台
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </Link>
      </div>

      <header className="grid gap-2.5 rounded-xl border border-line bg-bg p-4">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <StatusBadge tone={runStatusTone(run.status)}>{RUN_STATUS_LABELS[run.status]}</StatusBadge>
            <StatusBadge tone={runLaneTone(run.lane)} dot={false}>
              {RUN_LANE_LABELS[run.lane]}
            </StatusBadge>
            <h1 className="text-lg font-semibold text-ink">{run.courseTitle}</h1>
            {run.sectionTitle ? (
              <span className="border-l border-line pl-2 text-[12.5px] text-mut">{run.sectionTitle}</span>
            ) : null}
            {isLive ? <Badge variant="secondary">每 3 秒自动刷新</Badge> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" disabled={trace.refreshing} onClick={trace.reload}>
              <RefreshCw className={trace.refreshing ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden="true" />
              刷新
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={action.isPending('export')}
              onClick={() =>
                void action.run('export', () => downloadAgentRunJsonl(runId), { errorMessage: '导出日志失败' })
              }
            >
              <Download className="size-3.5" aria-hidden="true" />
              {action.isPending('export') ? '导出中…' : '导出 JSONL'}
            </Button>
          </div>
        </div>

        {run.summary ? <p className="m-0 text-[13px] leading-relaxed text-mut">{run.summary}</p> : null}

        {trace.error ? <Notice tone="error">刷新失败：{trace.error}</Notice> : null}
        {action.error ? <Notice tone="error">{action.error}</Notice> : null}

        <dl className="m-0 grid gap-2.5 border-t border-line pt-2.5 sm:grid-cols-3 md:grid-cols-6">
          {[
            ['开始时间', formatTime(run.startedAt)],
            ['总耗时', formatRunDuration(run.durationMs)],
            ['步骤 / 工具', `${run.stepCount} 步 · ${run.toolCallCount} 次工具`],
            [
              '模型与 Token',
              `${run.modelCallCount} 次 · ${formatNum(totalTokens)}${
                totalTokens > 0 ? `（入 ${formatNum(run.totalTokensIn)} / 出 ${formatNum(run.totalTokensOut)}）` : ''
              }`,
            ],
          ].map(([label, value]) => (
            <div key={label} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-[11px] text-mut">{label}</dt>
              <dd className="m-0 font-mono text-[13px] font-semibold tabular-nums text-ink">{value}</dd>
            </div>
          ))}
          <div className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-[11px] text-mut">异常计数</dt>
            <dd className={run.errorCount > 0 ? 'm-0 font-mono text-[13px] font-semibold text-destructive' : 'm-0 font-mono text-[13px] font-semibold text-ink'}>
              {run.errorCount}
            </dd>
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-[11px] text-mut">运行 ID</dt>
            <dd className="m-0">
              <CopyButton text={run.runId} label={run.runId} copiedLabel="已复制" variant="outline" size="xs" className="font-mono" />
            </dd>
          </div>
        </dl>
      </header>

      <Toolbar>
        <SegmentedControl
          options={STEP_FILTERS.map((tab) => ({ value: tab.key, label: `${tab.label} ${counts[tab.key]}` }))}
          value={filter}
          onChange={setFilter}
          ariaLabel="步骤分组"
        />
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="搜索工具名、callId、参数或回执正文…"
          ariaLabel="搜索步骤内容"
        />
        <ToolbarCount aria-live="polite">
          显示 {filteredSteps.length} / {steps.length} 步
        </ToolbarCount>
      </Toolbar>

      {filteredSteps.length === 0 && steps.length === 0 ? (
        <EmptyState title="这次运行没有记录步骤" description="运行尚未产生时间轴事件，或记录已过期清理。" />
      ) : (
        <div className="grid items-start gap-3.5 lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
          <TraceTimeline steps={filteredSteps} activeSeq={activeStep?.seq ?? null} onSelect={setSelectedSeq} />
          <TraceInspector step={activeStep} toolMeta={activeToolMeta} />
        </div>
      )}
    </section>
  )
}
