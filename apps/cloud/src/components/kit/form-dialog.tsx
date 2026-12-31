'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

/** 表单弹窗宽度三档（规范 §4）。 */
export type FormDialogSize = 'sm' | 'md' | 'lg'

/**
 * 表单弹窗（规范 §4）：新建 / 编辑的唯一形态。
 * 头部（标题 + 说明 + 关闭）与底部（取消 + 提交）固定，主体内部滚动；
 * 传 onSubmit 时整体是一个 form，回车即提交。
 */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  size = 'md',
  onSubmit,
  children,
  footer,
  className,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: React.ReactNode
  description?: React.ReactNode
  size?: FormDialogSize
  onSubmit?: (event: React.FormEvent) => void
  children: React.ReactNode
  footer?: React.ReactNode
  className?: string
}) {
  const body = (
    <>
      {/* 没有主体内容（如只有说明的确认弹窗）就不占位，避免头部与底部之间空一条 */}
      {children ? <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div> : null}
      {footer ? (
        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-line bg-soft/60 px-5 py-3 sm:flex-row sm:justify-end">
          {footer}
        </div>
      ) : null}
    </>
  )
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size={size}
        className={cn('flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden', className)}
      >
        <DialogHeader className="shrink-0 px-5 py-4">
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {onSubmit ? (
          <form className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
            {body}
          </form>
        ) : (
          body
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * 确认弹窗（规范 §3）：危险动作二次确认，确认按钮为危险色。
 * 点击确认不会自动关闭（preventDefault）——由调用方在请求完成后关闭，
 * 期间确认按钮可显示进行时文案；结果以提示条反馈。
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive = false,
  cancelLabel = '取消',
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: React.ReactNode
  description: React.ReactNode
  confirmLabel: string
  destructive?: boolean
  cancelLabel?: string
  onConfirm: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? 'destructive' : 'default'}
            onClick={(event) => {
              event.preventDefault()
              onConfirm()
            }}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
