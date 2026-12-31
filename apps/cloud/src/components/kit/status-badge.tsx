import * as React from 'react'
import { cn } from '@/lib/utils'

/**
 * 状态标签（规范 §3）：圆点 + 语义底。同一语义全站同色——
 * success 正常 / 启用 / 已开通，warn 未开通 / 冷却中，danger 已停用 / 失败，
 * neutral 未启用 / 不适用，info 默认 / 标记。
 */
export type StatusTone = 'success' | 'warn' | 'danger' | 'neutral' | 'info'

const TONE_CLASS: Record<StatusTone, string> = {
  success: 'bg-success-soft text-success',
  warn: 'bg-warn-soft text-warn',
  danger: 'bg-danger-soft text-destructive',
  neutral: 'bg-soft text-mut',
  info: 'bg-pri-soft text-primary',
}

/** 状态标签的类名：可点击的芯片触发器等要自己承载行为的形态直接用它。 */
export function statusBadgeClass(tone: StatusTone = 'neutral', className?: string): string {
  return cn(
    'inline-flex h-[22px] items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap',
    TONE_CLASS[tone],
    className,
  )
}

export function StatusBadge({
  tone = 'neutral',
  dot = true,
  children,
  className,
}: {
  tone?: StatusTone
  /** 是否显示语义圆点；纯属性标签（用途 / 角色 / 车道）关掉。 */
  dot?: boolean
  children: React.ReactNode
  /** 允许显式传 undefined：调用方常把可选的 className 转发进来。 */
  className?: string | undefined
}) {
  return (
    <span className={statusBadgeClass(tone, className)}>
      {dot ? <span className="size-1.5 rounded-full bg-current opacity-85" aria-hidden="true" /> : null}
      {children}
    </span>
  )
}
