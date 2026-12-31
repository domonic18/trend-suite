'use client'

import * as React from 'react'
import { AlertCircle, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

export type NoticeTone = 'success' | 'error' | 'info'

const NOTICE_TONE: Record<NoticeTone, string> = {
  success: 'border-transparent bg-success-soft text-success',
  error: 'border-transparent bg-danger-soft text-destructive',
  info: 'border-line bg-pri-soft text-primary',
}

/** 动作结果提示条（规范 §2）：同一时刻最多一条，可关闭。 */
export function Notice({
  tone = 'info',
  children,
  onDismiss,
  className,
}: {
  tone?: NoticeTone
  children: React.ReactNode
  onDismiss?: () => void
  className?: string
}) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'mb-3 flex items-start gap-2 rounded-md border px-3 py-2 text-[13px] leading-relaxed',
        NOTICE_TONE[tone],
        className,
      )}
    >
      <span className="min-w-0 flex-1">{children}</span>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="关闭提示"
          className="mt-0.5 shrink-0 cursor-pointer rounded-xs opacity-70 transition-opacity hover:opacity-100"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}

/** 空态（规范 §2）：文案区分「还没有」与「没有匹配的」。 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>
  title: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-bg px-4 py-11 text-center">
      {Icon ? <Icon className="mx-auto size-8 text-pri" strokeWidth={1.3} aria-hidden={true} /> : null}
      <h3 className="mt-2 text-sm font-medium text-ink">{title}</h3>
      {description ? <p className="mt-1 text-[12.5px] text-mut">{description}</p> : null}
      {action ? <div className="mt-3 flex justify-center">{action}</div> : null}
    </div>
  )
}

/** 列表加载失败（规范 §2）：替换列表区，带重试。 */
export function ErrorState({
  title = '加载失败',
  message,
  onRetry,
}: {
  title?: React.ReactNode
  message: React.ReactNode
  onRetry: () => void
}) {
  return (
    <div role="alert" className="rounded-xl border border-line bg-bg px-4 py-11 text-center">
      <AlertCircle className="mx-auto size-7 text-destructive" strokeWidth={1.5} aria-hidden="true" />
      <h3 className="mt-2 text-sm font-medium text-ink">{title}</h3>
      <p className="mt-1 text-[12.5px] text-mut">{message}</p>
      <div className="mt-3 flex justify-center">
        <Button variant="outline" size="sm" onClick={onRetry}>
          重试
        </Button>
      </div>
    </div>
  )
}
