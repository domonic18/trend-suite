'use client'

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import type { DslEditChrome } from './DslRenderer'
import { EDITABLE_SEG_BLOCK_CLASS, EDITABLE_SEG_CLASS, EDITABLE_SEG_SELECTED_CLASS, EDIT_BADGE_CLASS } from './docClasses'

/**
 * 编辑模式下的可点段（节编辑器注入）：散文段点选后由外部替换渲染（原位源码编辑框），
 * 图示 / 回放块带角标供检查器定位——只包一层壳，不改任何只读渲染。
 */

const EDITABLE_TARGETS = 'button, a, input, textarea, select, [role="button"]'

export function EditableSeg({
  line,
  kind,
  label,
  edit,
  children,
}: {
  line: number
  kind: 'prose' | 'figure' | 'replay'
  label?: string
  edit: DslEditChrome
  children: ReactNode
}) {
  const key = `${kind}-${line}`
  const selected = edit.selectedKey === key
  return (
    <div
      className={cn(
        EDITABLE_SEG_CLASS,
        kind !== 'prose' && EDITABLE_SEG_BLOCK_CLASS,
        selected && EDITABLE_SEG_SELECTED_CLASS,
      )}
      data-line={line}
      data-kind={kind}
      data-selected={selected || undefined}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest(EDITABLE_TARGETS)) return
        edit.onSelect({ kind, line })
      }}
    >
      {label ? <span className={EDIT_BADGE_CLASS}>{label}</span> : null}
      {children}
    </div>
  )
}
