'use client'

import { AlertTriangle, Clock, Cpu } from 'lucide-react'
import type { AgentTraceStepView, ToolCatalogItemView } from '@trend-suite/contracts'
import { ToolContract } from '@/features/agent-tools/ui/ToolContract'
import { formatNum, formatTime } from '@/features/lib/format'
import { formatRunDuration } from '../run-format'
import { STEP_STATUS_LABELS, stepStatusTone } from '../trace-filter'
import { StepIcon } from './TraceTimeline'
import { CodeBlock, CopyButton, InlineCode } from '@/components/kit/code-block'
import { StatusBadge } from '@/components/kit/status-badge'
import { cn } from '@/lib/utils'

const ICON_TONE: Record<AgentTraceStepView['status'], string> = {
  ok: 'bg-success-soft text-success',
  err: 'bg-danger-soft text-destructive',
  running: 'bg-pri-soft text-pri',
  info: 'bg-soft text-mut',
}

function InspectorSection({
  title,
  actions,
  children,
}: {
  title: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="grid min-w-0 gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  )
}

/** 步骤详情检查器：关联模型调用、工具入参 / 回执、正文或事件载荷。 */
export function TraceInspector({
  step,
  toolMeta,
}: {
  step: AgentTraceStepView | null
  toolMeta: ToolCatalogItemView | undefined
}) {
  if (!step) {
    return (
      <article
        aria-label="步骤详情检查器"
        className="rounded-xl border border-line bg-bg px-4 py-6 text-center text-[12.5px] text-mut"
      >
        请在左侧时间轴选择一条步骤查看详情。
      </article>
    )
  }

  return (
    <article aria-label="步骤详情检查器" className="grid min-w-0 gap-3.5 rounded-xl border border-line bg-bg p-4">
      <header className="border-b border-line pb-3">
        <div className="flex items-start gap-2.5">
          <span className={cn('inline-flex size-[34px] shrink-0 items-center justify-center rounded-[9px]', ICON_TONE[step.status])}>
            <StepIcon group={step.group} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15.5px] font-semibold text-ink">{step.label}</h2>
              <StatusBadge tone={stepStatusTone(step.status)} dot={false}>
                {STEP_STATUS_LABELS[step.status]}
              </StatusBadge>
              {step.toolName ? <InlineCode>{step.toolName}</InlineCode> : null}
            </div>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11.5px] tabular-nums text-mut">
              <span>#{step.seq}</span>
              <span>{formatTime(step.time)}</span>
              {step.durationMs !== null ? (
                <span className="inline-flex items-center gap-1">
                  <Clock className="size-3" aria-hidden="true" />
                  {formatRunDuration(step.durationMs)}
                </span>
              ) : null}
              <span>kind: {step.kind}</span>
            </p>
          </div>
        </div>
      </header>

      {step.callId || step.aiRunId ? (
        <div className="flex flex-wrap gap-x-4 gap-y-2 rounded-lg bg-soft px-3 py-2 text-xs">
          {step.callId ? (
            <span className="inline-flex items-center gap-2">
              <small className="text-faint">callId</small>
              <code className="font-mono text-[11.5px] text-ink">{step.callId}</code>
            </span>
          ) : null}
          {step.aiRunId ? (
            <span className="inline-flex items-center gap-2">
              <small className="text-faint">aiRunId</small>
              <code className="font-mono text-[11.5px] text-ink">{step.aiRunId}</code>
            </span>
          ) : null}
        </div>
      ) : null}

      {step.modelMeta ? (
        <InspectorSection
          title={
            <span className="inline-flex items-center gap-1.5">
              <Cpu className="size-3.5" aria-hidden="true" />
              关联模型调用
            </span>
          }
        >
          <dl className="m-0 grid gap-2 rounded-lg border border-line bg-soft px-3 py-2.5 sm:grid-cols-2 md:grid-cols-3">
            {[
              ['模型 / 厂商', `${step.modelMeta.model} · ${step.modelMeta.provider}`],
              ['任务阶段', step.modelMeta.taskKey],
              ['输入 / 输出 Token', `${formatNum(step.modelMeta.tokensIn)} / ${formatNum(step.modelMeta.tokensOut)}`],
              ['缓存 / 思考 Token', `${formatNum(step.modelMeta.tokensCached)} / ${formatNum(step.modelMeta.tokensReasoning)}`],
              ['模型耗时', formatRunDuration(step.modelMeta.latencyMs)],
            ].map(([label, value]) => (
              <div key={label} className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-[11px] text-mut">{label}</dt>
                <dd className="m-0 font-mono text-xs font-semibold break-anywhere text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        </InspectorSection>
      ) : null}

      {step.truncated ? (
        <p
          role="status"
          className="m-0 flex items-center gap-2 rounded-lg border border-warn bg-warn-soft px-3 py-2 text-xs text-warn"
        >
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
          该步骤的参数与回执总大小超过 48KB 预算，已脱敏并截断留存。
        </p>
      ) : null}

      {step.group === 'tool' ? (
        <>
          {toolMeta ? (
            <p className="m-0 rounded-lg bg-soft px-3 py-2 text-[12.5px] leading-relaxed text-mut">{toolMeta.description}</p>
          ) : null}

          <InspectorSection title="调用入参（已脱敏）">
            {step.args !== undefined ? (
              <ToolContract schema={toolMeta?.inputSchema ?? null} actual={step.args} />
            ) : (
              <div className="grid gap-1.5">
                <p className="m-0 text-xs text-mut">该历史调用未记录原始参数，仅展示摘要：</p>
                <CodeBlock>{step.text || '（无参数摘要）'}</CodeBlock>
              </div>
            )}
          </InspectorSection>

          <InspectorSection
            title="执行回执（已脱敏）"
            actions={step.result ? <CopyButton text={step.result} label="复制回执" /> : null}
          >
            <CodeBlock>{step.result ?? '（无回执内容）'}</CodeBlock>
          </InspectorSection>
        </>
      ) : (
        <>
          {step.text ? (
            <InspectorSection
              title={step.group === 'thinking' ? '思考过程' : '内容正文'}
              actions={<CopyButton text={step.text} label="复制正文" />}
            >
              <CodeBlock>{step.text}</CodeBlock>
            </InspectorSection>
          ) : null}

          {step.args !== undefined ? (
            <InspectorSection title="事件载荷">
              <CodeBlock>{JSON.stringify(step.args, null, 2)}</CodeBlock>
            </InspectorSection>
          ) : null}
        </>
      )}
    </article>
  )
}
