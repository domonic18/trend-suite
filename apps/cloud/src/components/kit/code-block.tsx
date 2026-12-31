'use client'

import * as React from 'react'
import { Check, ChevronRight, Copy } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useCopy } from '@/features/lib/useCopy'

/** 复制按钮：点一下复制 text，回执文案在 ms 内自动还原。 */
export function CopyButton({
  text,
  label = '复制',
  copiedLabel = '已复制',
  resetMs = 1600,
  variant = 'ghost',
  size = 'sm',
  className,
}: {
  text: string
  label?: string
  copiedLabel?: string
  resetMs?: number
  variant?: 'ghost' | 'outline'
  size?: 'xs' | 'sm'
  className?: string
}) {
  const { copied, copy } = useCopy(resetMs)
  const done = copied === 'copy'
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      onClick={() => void copy('copy', text)}
    >
      {done ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
      {done ? copiedLabel : label}
    </Button>
  )
}

/** 等宽代码块（YAML / JSON / 回执正文）：限高滚动，默认保留换行并折行。 */
export function CodeBlock({
  children,
  wrap = true,
  className,
}: {
  children: React.ReactNode
  /** false 时保留原始换行、横向滚动（结构化文本）。 */
  wrap?: boolean
  className?: string
}) {
  return (
    <pre
      className={cn(
        'max-h-[420px] overflow-auto rounded-lg border border-line bg-soft p-3 font-mono text-xs leading-relaxed text-ink',
        wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
        className,
      )}
    >
      {children}
    </pre>
  )
}

/** 行内等宽码（ID / 路径 / 键名）。 */
export function InlineCode({ children, className, ...props }: React.ComponentProps<'code'>) {
  return (
    <code
      className={cn('rounded-[5px] border border-line bg-soft px-1.5 font-mono text-[11.5px] text-mut', className)}
      {...props}
    >
      {children}
    </code>
  )
}

/**
 * 折叠块（基于 Radix Collapsible）：受控 / 非受控两用，标题行整行可点。
 */
export function Disclosure({
  trigger,
  children,
  open,
  onOpenChange,
  defaultOpen,
  className,
}: {
  trigger: React.ReactNode
  children: React.ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
  defaultOpen?: boolean
  className?: string
}) {
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      defaultOpen={defaultOpen}
      className={cn('overflow-hidden rounded-lg border border-line bg-soft', className)}
    >
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="group flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left text-[13px] font-medium text-ink hover:bg-soft"
        >
          <span className="flex min-w-0 items-center gap-2">{trigger}</span>
          <ChevronRight
            className="size-4 shrink-0 text-faint transition-transform group-data-[state=open]:rotate-90"
            aria-hidden="true"
          />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t border-line bg-bg p-3.5">{children}</CollapsibleContent>
    </Collapsible>
  )
}
