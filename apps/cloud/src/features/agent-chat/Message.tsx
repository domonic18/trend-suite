'use client'

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * 对话流消息行（arch/08 §6）：头像 + 正文。Agent 在左（头像「A」），教师在右
 * （头像「师」、主色气泡）。叙述、轮次块、确认卡与心跳行共用同一形态，
 * 不再各处手写 msg / m-av / m-body / m-meta / m-text 五件套。
 */

/** Agent 正文：紧凑行高，段落之间留 6px。 */
export const MESSAGE_TEXT_CLASS = 'text-[13px] leading-[1.78] text-ink [&_p]:mb-1.5 [&_p:last-child]:mb-0'
/** 教师气泡：主色底白字、右下角小半径（深浅主题下都醒目）。 */
const USER_TEXT_CLASS = 'max-w-full wrap-break-word rounded-[12px_12px_3px_12px] bg-pri px-3 py-2 text-white'
const META_CLASS = 'mb-[3px] flex items-center gap-1.5 text-[10.5px] text-faint'

export function Message({
  from,
  meta,
  children,
}: {
  from: 'user' | 'agent'
  /** 名字 · 时间一行；省略则不占位。 */
  meta?: ReactNode
  children: ReactNode
}) {
  const user = from === 'user'
  return (
    <div className={cn('mb-3.5 flex gap-2', user && 'flex-row-reverse')}>
      <span
        className={cn(
          'grid size-[22px] flex-none place-items-center rounded-[6px] text-[10px] font-bold',
          user ? 'bg-pri text-white' : 'bg-pri-soft text-pri',
        )}
      >
        {user ? '师' : 'A'}
      </span>
      <div className={cn(user ? 'flex max-w-[82%] flex-[0_1_auto] flex-col items-end' : 'min-w-0 flex-1')}>
        {meta ? <div className={META_CLASS}>{meta}</div> : null}
        {children}
      </div>
    </div>
  )
}

/** 教师消息的气泡正文。 */
export function UserBubble({ children }: { children: ReactNode }) {
  return <div className={cn(MESSAGE_TEXT_CLASS, USER_TEXT_CLASS)}>{children}</div>
}
