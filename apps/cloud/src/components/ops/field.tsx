'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

/**
 * 表单字段（规范 §4）：标签与控件 id 绑定、必填星标、一行说明或错误文案。
 */
export function Field({
  label,
  htmlFor,
  required,
  hint,
  error,
  children,
  className,
}: {
  label: React.ReactNode
  /** 控件 id；非表单控件（按钮组）省略。 */
  htmlFor?: string
  required?: boolean
  hint?: React.ReactNode
  error?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('grid content-start gap-1.5', className)}>
      <Label htmlFor={htmlFor}>
        {label}
        {required ? (
          <span className="text-destructive" aria-hidden="true">
            *
          </span>
        ) : null}
      </Label>
      {children}
      {error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : hint ? (
        <p className="text-[11.5px] leading-relaxed text-faint">{hint}</p>
      ) : null}
    </div>
  )
}

/** 字段排布：桌面两列、窄屏单列；跨列字段加 `sm:col-span-2`。 */
export function FieldGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('grid gap-x-4 gap-y-3.5 sm:grid-cols-2', className)}>{children}</div>
}

/** 布尔选项：标题 + 说明 + 开关（不用裸复选框）。 */
export function SwitchRow({
  label,
  description,
  checked,
  onCheckedChange,
  disabled,
  id,
  className,
}: {
  label: React.ReactNode
  description?: React.ReactNode
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  id: string
  className?: string
}) {
  return (
    <div className={cn('flex items-center justify-between gap-3 rounded-md border border-line px-3 py-2.5', className)}>
      <div className="min-w-0">
        <Label htmlFor={id} className="text-[13.5px] text-ink">
          {label}
        </Label>
        {description ? <p className="mt-0.5 text-[11.5px] leading-relaxed text-faint">{description}</p> : null}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
    </div>
  )
}
