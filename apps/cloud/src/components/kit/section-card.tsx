import * as React from 'react'
import { cn } from '@/lib/utils'

/**
 * 内容卡片：标题 + 一句说明 + 右侧动作 + 内容。
 * 页面里「一块有标题的内容」都用它，不再各自写卡片边框与标题字号。
 */
export function SectionCard({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
  bodyClassName?: string
}) {
  return (
    <section className={cn('min-w-0 rounded-xl border border-line bg-bg p-4', className)}>
      {title || actions ? (
        <header className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            {title ? <h3 className="text-[14.5px] font-semibold text-ink">{title}</h3> : null}
            {description ? <p className="mt-0.5 text-xs text-mut">{description}</p> : null}
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={cn('min-w-0', bodyClassName)}>{children}</div>
    </section>
  )
}

/**
 * 指标卡（KPI）：标签 + 图标 + 主数值 + 补充说明。
 * tone 只给主数值换语义色（warn 接近阈值 / danger 超限 / muted 无数据）。
 */
export function StatCard({
  label,
  icon: Icon,
  value,
  unit,
  tone,
  children,
  className,
}: {
  label: React.ReactNode
  icon?: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>
  value: React.ReactNode
  unit?: React.ReactNode
  tone?: 'warn' | 'danger' | 'muted' | undefined
  children?: React.ReactNode
  className?: string
}) {
  return (
    <article className={cn('flex min-w-0 flex-col gap-1 rounded-xl border border-line bg-bg p-4', className)}>
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-mut">
        <span>{label}</span>
        {Icon ? <Icon className="shrink-0 text-faint" aria-hidden="true" /> : null}
      </div>
      <strong
        className={cn(
          'flex items-baseline gap-1.5 text-2xl leading-tight font-bold tabular-nums',
          tone === 'danger' ? 'text-destructive' : tone === 'warn' ? 'text-warn' : tone === 'muted' ? 'text-mut' : 'text-ink',
        )}
      >
        {value}
        {unit ? <small className="text-xs font-medium text-mut">{unit}</small> : null}
      </strong>
      {children}
    </article>
  )
}
