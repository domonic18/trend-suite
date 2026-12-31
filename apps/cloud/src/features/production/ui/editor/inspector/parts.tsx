'use client'

import type { ReactNode } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { cn } from '@/lib/utils'

/**
 * 检查器版式常量与小件：三个面板（文本 / 图示 / K 线）共用，
 * 度量沿用原 `.ins-*` 全局类，迁到 Tailwind 后由这里单一承载。
 */

export const PANEL_CLASS = 'pt-1 pb-4'
export const SECTION_CLASS = 'border-b border-line px-4 py-2.5'
export const SECTION_TITLE_CLASS = 'm-0 mb-2 text-[12px] font-semibold tracking-[0.02em] text-ink'
export const TIP_CLASS = 'm-0 text-[12px] leading-[1.65] text-mut'
export const ACTIONS_CLASS = 'flex flex-wrap gap-2 px-4 pt-2.5 pb-1'

/** 素材缩略图：SVG 矢量与位图同一外框（4:3）。 */
export const THUMB_CLASS =
  'block aspect-4/3 w-full overflow-hidden rounded-[5px] border border-line bg-white object-cover [&_svg]:block [&_svg]:size-full'
export const EMPTY_THUMB_CLASS =
  'flex aspect-4/3 w-full items-center justify-center rounded-[5px] border border-line bg-soft text-[11px] text-mut'

/** 锚 / 案例股清单：左侧等宽标识，右侧原文最多两行。 */
export const UNIT_LIST_CLASS = 'm-0 flex list-none flex-col gap-1.5 p-0'
export const UNIT_ITEM_CLASS = 'flex items-baseline gap-2 text-[12px]'
export const UNIT_KEY_CLASS = 'shrink-0 font-mono text-pri-deep'
export const UNIT_TEXT_CLASS = 'line-clamp-2 text-ink'

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={SECTION_CLASS}>
      <h4 className={SECTION_TITLE_CLASS}>{title}</h4>
      {children}
    </section>
  )
}

/** 面板内失败提示：默认与两侧留白对齐（面板自身已有 px-4）。 */
export function Fail({ text, className }: { text: string; className?: string }) {
  return (
    <Alert variant="destructive" className={cn('mx-4 mt-2', className)}>
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  )
}
