'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'

/**
 * 主从分栏：左侧条目列表（桌面吸附、可滚）+ 右侧详情。
 * 窄屏自动叠成上下两段。
 */
export function MasterDetail({
  list,
  children,
  listWidth = 272,
}: {
  list: React.ReactNode
  children: React.ReactNode
  listWidth?: number
}) {
  return (
    <div
      className="grid items-start gap-4 lg:grid-cols-[var(--list-w)_minmax(0,1fr)]"
      style={{ '--list-w': `${listWidth}px` } as React.CSSProperties}
    >
      {list}
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** 条目列表容器：卡片 + 桌面吸附 + 限高滚动。 */
export function ListPanel({
  ariaLabel,
  children,
  className,
}: {
  ariaLabel: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <nav
      aria-label={ariaLabel}
      className={cn(
        'flex max-h-60 flex-col gap-1 overflow-y-auto rounded-xl border border-line bg-bg p-2 lg:sticky lg:top-4 lg:max-h-[calc(100vh-210px)]',
        className,
      )}
    >
      {children}
    </nav>
  )
}

/** 列表条目：整行可点，当前项高亮（aria-current）。 */
export function ListPanelItem({
  active,
  onSelect,
  icon,
  children,
}: {
  active: boolean
  onSelect: () => void
  icon?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-current={active ? 'true' : undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left text-ink transition-colors',
        active ? 'border-pri bg-pri-soft' : 'border-transparent hover:bg-soft',
      )}
    >
      {icon ? (
        <span
          className={cn(
            'inline-flex size-7 shrink-0 items-center justify-center rounded-[7px]',
            active ? 'bg-bg text-pri' : 'bg-soft text-mut',
          )}
          aria-hidden="true"
        >
          {icon}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-col gap-0.5">{children}</span>
    </button>
  )
}
