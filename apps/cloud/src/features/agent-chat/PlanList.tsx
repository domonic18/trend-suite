'use client'

import type { PlanItem } from './fold-events'

/**
 * 执行计划清单（arch/08 v9 §6，Codex / Claude Code 形态）：流内活挂件，
 * Agent 更新时原地刷新。勾选四态：完成=实底白勾+置灰、进行中=脉冲点+高亮、
 * 跳过=划线置灰、待办=空心框。
 */
export function PlanList({
  title,
  items,
}: {
  title: string | null
  items: PlanItem[]
}) {
  const done = items.filter((item) => item.state === 'done' || item.state === 'skipped').length
  return (
    <div className="atodo">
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
      <ul className="atodo-list">
        {items.map((item) => (
          <li key={item.id} className={itemClass(item.state)}>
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
              ) : null}
            </span>
            <span className="atodo-txt">{item.label}</span>
            {item.state === 'active' ? <span className="atodo-run">进行中</span> : null}
            {item.state === 'skipped' ? <span className="atodo-run">已跳过</span> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

function itemClass(state: PlanItem['state']): string {
  if (state === 'done' || state === 'skipped') return 'atodo-i done'
  if (state === 'active') return 'atodo-i doing'
  return 'atodo-i'
}
