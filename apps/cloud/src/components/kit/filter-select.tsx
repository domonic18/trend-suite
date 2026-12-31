'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/** 「全部」哨兵值：Radix Select 的 value 不能为空串，用它承载「未筛选」。 */
export const ALL_OPTION = '__all__'

export type FilterOption<T extends string> = { value: T; label: string }

/**
 * 筛选下拉：value 为 undefined 表示「全部」（给 allLabel 时才有这一项）。
 * 面板不再各自写 `value ?? ALL` 与 `value === ALL ? undefined : value` 的来回转换。
 */
export function FilterSelect<T extends string>({
  value,
  onChange,
  options,
  allLabel,
  ariaLabel,
  className,
}: {
  value: T | undefined
  onChange: (next: T | undefined) => void
  options: readonly FilterOption<T>[]
  /** 「全部」项的文案；省略则没有「全部」项（value 必须有值）。 */
  allLabel?: string
  ariaLabel: string
  className?: string
}) {
  return (
    <Select
      value={value ?? (allLabel ? ALL_OPTION : '')}
      onValueChange={(next) => onChange(next === ALL_OPTION ? undefined : (next as T))}
    >
      <SelectTrigger className={cn('h-9', className)} aria-label={ariaLabel}>
        <SelectValue placeholder={allLabel} />
      </SelectTrigger>
      <SelectContent>
        {allLabel ? <SelectItem value={ALL_OPTION}>{allLabel}</SelectItem> : null}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
