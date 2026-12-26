import React from 'react'

/**
 * 包内自带的三个基础控件：替代云端管理台 shadcn Badge / Button / Alert。
 * 共享包不依赖任何宿主组件库与 Tailwind——样式由 WIDGET_CSS 提供，
 * 观感与云端原有组件同口径（.w-tag / .w-btn / .w-alert）。
 */

export function WidgetBadge({
  tone,
  title,
  children,
}: {
  tone: 'gray' | 'ready' | 'draft'
  title?: string | undefined
  children: React.ReactNode
}): React.ReactElement {
  return (
    <span className={`w-tag ${tone}`} title={title}>
      {children}
    </span>
  )
}

export function WidgetButton({
  variant = 'outline',
  onClick,
  disabled,
  children,
}: {
  variant?: 'outline' | 'link' | undefined
  onClick?: (() => void) | undefined
  disabled?: boolean | undefined
  children: React.ReactNode
}): React.ReactElement {
  return (
    <button
      type="button"
      className={`w-btn w-btn-${variant}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  )
}

export function WidgetAlert({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div className="w-alert" role="alert">
      <div className="w-alert-desc">{children}</div>
    </div>
  )
}
