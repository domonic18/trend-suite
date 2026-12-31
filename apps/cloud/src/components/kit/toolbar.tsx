'use client'

import * as React from 'react'
import { Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'

/**
 * 运营后台工具栏（规范 §2）：左筛选、右计数与主操作；控件统一 h-9、间距 gap-2。
 */
export function Toolbar({ children, className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div className={cn('mb-3 flex flex-wrap items-center gap-2', className)} {...props}>
      {children}
    </div>
  )
}

export function ToolbarSpacer() {
  return <span className="flex-1" aria-hidden="true" />
}

export function ToolbarCount({ children, className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span className={cn('text-xs whitespace-nowrap text-mut', className)} {...props}>
      {children}
    </span>
  )
}

export type SegmentOption<T extends string> = { value: T; label: string }

/** 分段筛选控件（状态 / 用途）：单选，当前项白底加粗。 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  options: readonly SegmentOption<T>[]
  value: T
  onChange: (next: T) => void
  ariaLabel: string
  className?: string
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn('inline-flex max-w-full flex-wrap rounded-md border border-line bg-soft p-0.5', className)}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            'h-7 cursor-pointer rounded-[8px] px-3 text-[12.5px] whitespace-nowrap transition-colors',
            option.value === value ? 'bg-bg font-semibold text-ink shadow-xs' : 'text-mut hover:text-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** 搜索框：与工具栏其他控件同高，窄屏占满一行。 */
export function SearchInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className,
}: {
  value: string
  onChange: (next: string) => void
  placeholder: string
  ariaLabel: string
  className?: string
}) {
  return (
    <div className={cn('relative w-full sm:w-64', className)}>
      <Search
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint"
        aria-hidden="true"
      />
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="h-9 pl-9"
      />
    </div>
  )
}
