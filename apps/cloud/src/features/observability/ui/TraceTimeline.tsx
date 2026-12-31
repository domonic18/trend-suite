'use client'

import { Brain, HelpCircle, Info, MessageSquare, Sparkles, Wrench } from 'lucide-react'
import type { AgentTraceStepView } from '@trend-suite/contracts'
import { formatNum } from '@/features/lib/format'
import { formatRunDuration } from '../run-format'
import { formatStepClock, stepTokens } from '../trace-filter'
import { cn } from '@/lib/utils'

/** 步骤分组图标（时间轴与检查器共用）。 */
export function StepIcon({ group }: { group: AgentTraceStepView['group'] }) {
  switch (group) {
    case 'thinking':
      return <Brain className="size-3.5" aria-hidden="true" />
    case 'model':
      return <Sparkles className="size-3.5" aria-hidden="true" />
    case 'tool':
      return <Wrench className="size-3.5" aria-hidden="true" />
    case 'message':
      return <MessageSquare className="size-3.5" aria-hidden="true" />
    case 'question':
      return <HelpCircle className="size-3.5" aria-hidden="true" />
    default:
      return <Info className="size-3.5" aria-hidden="true" />
  }
}

const DOT_TONE: Record<AgentTraceStepView['status'], string> = {
  ok: 'bg-success',
  err: 'bg-destructive',
  running: 'bg-pri',
  info: 'bg-mut',
}

/** 步骤时间轴：左侧列表，点选一步在右侧检查器看详情。 */
export function TraceTimeline({
  steps,
  activeSeq,
  onSelect,
}: {
  steps: readonly AgentTraceStepView[]
  activeSeq: number | null
  onSelect: (seq: number) => void
}) {
  return (
    <aside
      aria-label="步骤时间轴"
      className="flex max-h-[360px] flex-col gap-1.5 overflow-y-auto rounded-xl border border-line bg-bg p-2 lg:sticky lg:top-16 lg:max-h-[calc(100vh-230px)]"
    >
      {steps.length === 0 ? (
        <p className="m-0 px-3 py-6 text-center text-[12.5px] text-mut">当前筛选或搜索下没有匹配的步骤。</p>
      ) : (
        steps.map((step) => {
          const selected = activeSeq === step.seq
          const tokens = stepTokens(step)
          return (
            <button
              key={step.seq}
              type="button"
              aria-current={selected ? 'true' : undefined}
              onClick={() => onSelect(step.seq)}
              className={cn(
                'grid w-full cursor-pointer gap-1 rounded-lg border px-2.5 py-2 text-left text-ink transition-colors',
                selected ? 'border-pri bg-pri-soft' : 'border-transparent hover:bg-soft',
              )}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <span className={cn('size-[7px] shrink-0 rounded-full', DOT_TONE[step.status])} aria-hidden="true" />
                <span className="shrink-0 font-mono text-[11px] text-faint">#{step.seq}</span>
                <span
                  className={cn(
                    'inline-flex size-[22px] shrink-0 items-center justify-center rounded-[6px]',
                    selected ? 'bg-bg text-pri' : 'bg-soft text-mut',
                  )}
                >
                  <StepIcon group={step.group} />
                </span>
                <strong className="truncate text-[12.5px] font-semibold text-ink">{step.label}</strong>
                {step.toolName ? (
                  <code className="ml-auto max-w-[130px] shrink-0 truncate rounded-[5px] border border-line bg-soft px-1.5 font-mono text-[10.5px] text-mut">
                    {step.toolName}
                  </code>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-[13px] font-mono text-[10.5px] tabular-nums text-faint">
                <span>{formatStepClock(step.time)}</span>
                {step.durationMs !== null ? <span>{formatRunDuration(step.durationMs)}</span> : null}
                {tokens !== null ? <span>{formatNum(tokens)} tok</span> : null}
                {step.truncated ? <span className="text-warn">已截断</span> : null}
              </div>
              {step.snippet ? (
                <p className="m-0 truncate pl-[13px] text-xs text-mut">{step.snippet}</p>
              ) : null}
            </button>
          )
        })
      )}
    </aside>
  )
}
