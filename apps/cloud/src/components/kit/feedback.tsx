'use client'

import * as React from 'react'
import { AlertCircle, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'

export type NoticeTone = 'success' | 'error' | 'warn' | 'info'

const NOTICE_TONE: Record<NoticeTone, string> = {
  success: 'border-transparent bg-success-soft text-success',
  error: 'border-transparent bg-danger-soft text-destructive',
  warn: 'border-transparent bg-warn-soft text-warn',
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
      {/* 内容用 div 承载：提示里可以放段落与按钮（span 只收短语内容） */}
      <div className="min-w-0 flex-1">{children}</div>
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
  compact = false,
}: {
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>
  title: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
  /** 卡片内的小块空态（不占整页高度）。 */
  compact?: boolean
}) {
  return (
    <div
      className={cn(
        'rounded-xl border border-dashed border-line bg-bg px-4 text-center',
        compact ? 'py-6' : 'py-11',
      )}
    >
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
  /** 省略则不给重试按钮（调用方自己提供恢复动作时）。 */
  onRetry?: (() => void) | undefined
}) {
  return (
    <div role="alert" className="rounded-xl border border-line bg-bg px-4 py-11 text-center">
      <AlertCircle className="mx-auto size-7 text-destructive" strokeWidth={1.5} aria-hidden="true" />
      <h3 className="mt-2 text-sm font-medium text-ink">{title}</h3>
      <p className="mt-1 text-[12.5px] text-mut">{message}</p>
      {onRetry ? (
        <div className="mt-3 flex justify-center">
          <Button variant="outline" size="sm" onClick={onRetry}>
            重试
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/**
 * 异步区块三态（加载 / 失败 / 就绪）：把 useAsyncResource 的前两态收进一处，
 * 就绪后渲染 children。骨架与错误态的形态由调用方给（骨架与真实版面同形）。
 */
export function AsyncBoundary({
  loading,
  error,
  onRetry,
  errorTitle,
  skeleton,
  children,
}: {
  loading: boolean
  error?: React.ReactNode | null
  onRetry?: (() => void) | undefined
  errorTitle?: React.ReactNode
  skeleton: React.ReactNode
  children: React.ReactNode
}) {
  if (loading) return <>{skeleton}</>
  if (error) return <ErrorState title={errorTitle} message={error} onRetry={onRetry} />
  return <>{children}</>
}
