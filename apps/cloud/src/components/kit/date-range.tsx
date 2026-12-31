'use client'

import * as React from 'react'
import { Input } from '@/components/ui/input'

/** 起止日期对：两个原生日期框，from 不晚于 to；值变化时各自回调。 */
export function DateRangeField({
  from,
  to,
  onChange,
  max,
  fromLabel = '开始日期',
  toLabel = '结束日期',
}: {
  from: string
  to: string
  onChange: (next: { from?: string; to?: string }) => void
  /** 允许的最大日期（通常是今天）。 */
  max?: string
  fromLabel?: string
  toLabel?: string
}) {
  return (
    <div className="inline-flex items-center gap-1.5">
      <Input
        type="date"
        aria-label={fromLabel}
        className="h-9 w-[148px]"
        value={from}
        max={to || max}
        onChange={(event) => onChange({ from: event.target.value })}
      />
      <span className="text-xs text-faint" aria-hidden="true">
        至
      </span>
      <Input
        type="date"
        aria-label={toLabel}
        className="h-9 w-[148px]"
        value={to}
        min={from || undefined}
        max={max}
        onChange={(event) => onChange({ to: event.target.value })}
      />
    </div>
  )
}
