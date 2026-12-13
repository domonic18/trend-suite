'use client'

import { Fragment, useEffect, useRef } from 'react'
import type { PlanItem } from './fold-events'

/**
 * 执行计划清单（arch/08 v9 §6，Codex / Claude Code 形态）：流内活挂件，
 * Agent 更新时原地刷新。勾选五态：完成=实底白勾+置灰、进行中=脉冲点+高亮、
 * 挂起=琥珀感叹号+徽标、跳过=划线置灰、待办=空心框。
 * board 形态 = 课程级总执行计划（引擎维护，每节一条）：长课列表内部滚动，
 * 进行中的节自动滚进视野——只调容器自身 scrollTop，不劫持外层对话流滚动。
 */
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
    <div className={variant === 'board' ? 'atodo atodo-board' : 'atodo'}>
      <div className="atodo-h">
        <svg className="atodo-ic" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M2.5 3.5h11M2.5 8h11M2.5 12.5h7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
        <b>{title ?? '执行计划'}</b>
        <span className="grow" />
        <span className="atodo-n">
          {done}/{items.length}
        </span>
      </div>
      <ul ref={listRef} className="atodo-list">
        {items.map((item, index) => (
          <Fragment key={item.id}>
            {item.group !== null && item.group !== items[index - 1]?.group ? (
              <li className="atodo-g">{item.group}</li>
            ) : null}
            <li className={itemClass(item.state)} data-plan-state={item.state}>
            <span className="atodo-box" aria-hidden="true">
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
                <span className="atodo-spin" />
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
            <span className="atodo-txt">{item.label}</span>
            {item.state === 'active' ? <span className="atodo-run">进行中</span> : null}
            {item.state === 'skipped' ? <span className="atodo-run">已跳过</span> : null}
            {item.state === 'suspended' ? <span className="atodo-susp">挂起</span> : null}
            </li>
          </Fragment>
        ))}
      </ul>
    </div>
  )
}

function itemClass(state: PlanItem['state']): string {
  if (state === 'done' || state === 'skipped') return 'atodo-i done'
  if (state === 'active') return 'atodo-i doing'
  if (state === 'suspended') return 'atodo-i susp'
  return 'atodo-i'
}
