'use client'

import { Fragment, useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'
import type { PlanItem } from './fold-events'

/**
 * 执行计划清单（arch/08 v9 §6，Codex / Claude Code 形态）：流内活挂件，
 * Agent 更新时原地刷新。勾选五态：完成=实底白勾+置灰、进行中=脉冲点+高亮、
 * 挂起=琥珀感叹号+徽标、跳过=划线置灰、待办=空心框。
 * board 形态 = 课程级总执行计划（引擎维护，每节一条）：长课列表内部滚动，
 * 进行中的节自动滚进视野——只调容器自身 scrollTop，不劫持外层对话流滚动。
 */

/** 勾选框：待办空心；完成实底；进行中主色描边；挂起琥珀底。 */
const BOX_CLASS = cn(
  'mt-[1.5px] grid size-[14px] flex-none place-items-center rounded-[4px] border-[1.5px] border-line bg-bg text-white [&_svg]:size-2.5',
  'group-data-[plan-state=done]:border-success group-data-[plan-state=done]:bg-success',
  'group-data-[plan-state=active]:border-pri',
  'group-data-[plan-state=suspended]:border-warn group-data-[plan-state=suspended]:bg-warn-soft group-data-[plan-state=suspended]:text-warn',
)
/** 行尾徽标（进行中 / 已跳过 / 挂起）。 */
const TAG_CLASS = 'mt-px ml-auto flex-none rounded-full px-[7px] py-px text-[10px] font-semibold'

export function PlanList({
  title,
  items,
  variant = 'inline',
}: {
  title: string | null
  items: PlanItem[]
  variant?: 'inline' | 'board'
}) {
  const listRef = useRef<HTMLUListElement>(null)
  const firstActiveId = items.find((item) => item.state === 'active')?.id ?? null
  const board = variant === 'board'

  useEffect(() => {
    if (variant !== 'board' || !firstActiveId) return
    const list = listRef.current
    if (!list || list.scrollHeight <= list.clientHeight) return
    const target = list.querySelector<HTMLElement>('[data-plan-state="active"]')
    if (!target) return
    const listRect = list.getBoundingClientRect()
    const itemRect = target.getBoundingClientRect()
    const relTop = itemRect.top - listRect.top + list.scrollTop
    const relBottom = itemRect.bottom - listRect.top + list.scrollTop
    if (relTop < list.scrollTop) {
      list.scrollTop = relTop
    } else if (relBottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = relBottom - list.clientHeight
    }
  }, [variant, firstActiveId])

  const done = items.filter((item) => item.state === 'done' || item.state === 'skipped').length
  return (
    <div className={cn('mt-2 mb-3 rounded-[10px] border border-line bg-soft px-2.5 pt-2 pb-1', board && 'my-0.5')}>
      <div className="flex items-center gap-1.5 text-[11.5px] text-mut">
        <svg className="size-[13px]" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M2.5 3.5h11M2.5 8h11M2.5 12.5h7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
        <b>{title ?? '执行计划'}</b>
        <span className="flex-1" />
        <span className="font-mono text-[10.5px] font-semibold text-faint">
          {done}/{items.length}
        </span>
      </div>
      <ul
        ref={listRef}
        className={cn('flex flex-col gap-0.5 pb-1.5', board && 'mt-1.5 max-h-[min(42vh,360px)] overflow-y-auto')}
      >
        {items.map((item, index) => (
          <Fragment key={item.id}>
            {item.group !== null && item.group !== items[index - 1]?.group ? (
              <li className="mt-[3px] border-t border-dashed border-line px-0.5 pt-[7px] pb-px text-[11px] font-semibold text-faint first:mt-0 first:border-t-0 first:pt-0.5">
                {item.group}
              </li>
            ) : null}
            <li
              className={cn(
                'group flex items-start gap-2 px-0.5 py-1 text-xs leading-[1.55] text-mut',
                item.state === 'active' && 'font-semibold text-ink',
                item.state === 'suspended' && 'font-semibold text-warn',
              )}
              data-plan-state={item.state}
            >
              <span className={BOX_CLASS} aria-hidden="true">
                {item.state === 'done' ? (
                  <svg viewBox="0 0 12 12">
                    <path
                      d="M2.5 6.5l2.5 2.5 4.5-5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : item.state === 'active' ? (
                  <span className="size-2.5 animate-spin rounded-full border-[1.5px] border-pri/30 border-t-pri" />
                ) : item.state === 'suspended' ? (
                  <svg viewBox="0 0 12 12">
                    <path
                      d="M6 2.6v4.2M6 9.2h.01"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    />
                  </svg>
                ) : null}
              </span>
              <span
                className={cn(
                  (item.state === 'done' || item.state === 'skipped') && 'text-faint line-through decoration-faint',
                )}
              >
                {item.label}
              </span>
              {item.state === 'active' ? <span className={cn(TAG_CLASS, 'bg-pri-soft text-pri')}>进行中</span> : null}
              {item.state === 'skipped' ? <span className={cn(TAG_CLASS, 'bg-pri-soft text-pri')}>已跳过</span> : null}
              {item.state === 'suspended' ? (
                <span className={cn(TAG_CLASS, 'bg-warn-soft text-warn')}>挂起</span>
              ) : null}
            </li>
          </Fragment>
        ))}
      </ul>
    </div>
  )
}
