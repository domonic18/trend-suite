'use client'

import { cn } from '@/lib/utils'
import type { AgentEventView } from '@trend-suite/contracts'

// ---------------------------------------------------------------- 散件

/**
 * 「已被后续提问取代」只适用于模型中断卡（对应服务端 409 防过期）：
 * 审阅卡等 server 卡绑定确定性动作，无论后面来了几张新卡都可补答——
 * 两节并行各自发卡时，先到的那张不能被取代说明杀掉唯一入口。
 */
export function isSuperseded(
  event: Extract<AgentEventView, { kind: 'ask' }>,
  answered: boolean,
  pendingAskId: string | null,
): boolean {
  return !answered && event.source === 'agent' && pendingAskId !== event.id
}

export function AnswerLine({ event }: { event: Extract<AgentEventView, { kind: 'answer' }> }) {
  return (
    <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-pri-soft px-2.5 py-[5px] text-xs text-pri">
      已选：<b className="font-semibold">{event.label}</b>
      {event.note ? <span className="text-mut">（附言：{event.note}）</span> : null}
    </div>
  )
}

/** 本轮制作收尾（production_completed）：文案自带完成计数与挂起提示。 */
export function SummaryCard({ event }: { event: Extract<AgentEventView, { kind: 'note' }> }) {
  const ok = event.level === 'ok'
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-1 rounded-[var(--r-ctrl)] border bg-bg px-3 py-2',
        ok
          ? 'border-[color-mix(in_srgb,var(--p-acc)_40%,var(--p-line))]'
          : 'border-[color-mix(in_srgb,var(--p-err)_40%,var(--p-line))] bg-danger-soft',
      )}
    >
      <div className="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-ink">
        <span className={cn('w-4 flex-none text-center text-xs text-mut', ok && 'text-success')} aria-hidden="true">
          {ok ? '✓' : '⏸'}
        </span>
        <span>{event.text}</span>
      </div>
    </div>
  )
}

export function clockOf(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
