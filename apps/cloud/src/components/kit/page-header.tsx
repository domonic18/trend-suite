import * as React from 'react'
import { cn } from '@/lib/utils'

/**
 * 控制台页头（docs/standard/02控制台前端界面规范.md §3）：全页唯一 h1 +
 * 一句话说明 + 右侧动作区（页签分段 / 刷新 / 主操作）。
 */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  return (
    <header className={cn('mt-6 mb-5 flex flex-wrap items-start justify-between gap-4', className)}>
      <div className="min-w-0">
        <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-ink">{title}</h1>
        {description ? (
          <p className="mt-1.5 max-w-[72ch] text-[13px] leading-relaxed text-mut">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}
