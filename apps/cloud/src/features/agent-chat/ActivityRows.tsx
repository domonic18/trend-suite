'use client'

import { Brain, FilePen, FolderSearch, ListTodo, Search, Wrench, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/lib/utils'
import { ChatMarkdown } from './ChatMarkdown'
import { groupActivities, groupDurationText, groupReactKey, modelOfGroup, type RowModel } from './group-activities'
import { type ActivityRow, type PlanView } from './fold-events'
import { PlanList } from './PlanList'

/**
 * 活动行（arch/08 §6，主流 Agent 消息流形态）：思考 / 读取 / 写入 / 动作统一为
 * **常驻**可折叠行——行 = 类型图标（读=找资料、写=写文件、检索=放大镜、动作=扳手、
 * 思考=脑）+ 人话标签（完成态「已…」，文字即状态）+ 摘要 + 尾部折叠箭头；进行中
 * 图标旋转、失败图标转红、完成即静态。展开显示内容详情（思考文本 / 调用参数与
 * 结果摘要）。相邻同类行聚合成「已… N 次」（读取类跨标签聚成「已查阅课程资料
 * N 次」；展开看逐条），在途的那一行单独成行、收口后再并进聚合。原始 JSON 与
 * 内部工具名不出现：label / argsSummary / resultSummary 都是服务端算好的教师口径。
 */

/** 行首图标：思考一行一族；工具按 op 选（null/op 缺省按动作）。 */
function iconOf(model: Pick<RowModel, 'kind' | 'op'>): LucideIcon {
  if (model.kind === 'thinking') return Brain
  switch (model.op) {
    case 'read':
      return FolderSearch
    case 'write':
      return FilePen
    case 'search':
      return Search
    default:
      return Wrench
  }
}

/** 行本体（图标 + 标签 + 摘要 + 耗时）。 */
export const A_ROW_CLASS = 'flex min-w-0 items-center gap-2 rounded-[6px] px-1.5 py-[3px] text-[12.5px] text-mut'
/** 可展开行：摘要可点（悬停提亮），尾部带 › 折叠指示（紧跟文字，展开时转 90°）。 */
export const A_ROW_DETAIL_CLASS = cn(
  '[&>summary]:cursor-pointer [&>summary]:list-none [&>summary::-webkit-details-marker]:hidden',
  '[&>summary:hover]:bg-soft [&>summary:hover]:text-ink',
  "[&>summary::after]:flex-none [&>summary::after]:pl-[7px] [&>summary::after]:text-[13px] [&>summary::after]:leading-none [&>summary::after]:text-faint [&>summary::after]:transition-transform [&>summary::after]:duration-100 [&>summary::after]:content-['›']",
  '[&[open]>summary::after]:rotate-90',
)
export const A_ICON_CLASS = 'inline-block flex-none text-faint'
export const A_TEXT_CLASS = 'min-w-0 wrap-anywhere'
/** 展开后的详情：左侧一根竖线，缩进在图标之下。 */
export const A_DETAIL_CLASS = 'mt-0.5 mr-0 mb-1.5 ml-[19px] border-l border-line py-1 pl-3 text-[12.5px] text-mut [&_p]:mb-1'
const A_ARGS_CLASS = 'text-faint'
const A_ERR_CLASS = 'text-destructive'
const A_META_CLASS = 'flex-none pl-1.5 font-mono text-[11px] text-faint'

function RowView({ model }: { model: RowModel }) {
  const [open, setOpen] = useState(false)
  const running = model.status === 'running'
  const Icon = iconOf(model)
  const duration = groupDurationText(model)
  const body = (
    <>
      <Icon
        className={cn(A_ICON_CLASS, running && 'animate-spin text-pri', model.status === 'err' && 'text-destructive')}
        size={14}
        aria-hidden="true"
      />
      <span
        className={cn(
          A_TEXT_CLASS,
          running &&
            "[&::after]:ml-px [&::after]:animate-caret-blink [&::after]:text-pri [&::after]:content-['▍']",
        )}
      >
        {model.label}
        {model.argsSummary ? <span className={A_ARGS_CLASS}> · {model.argsSummary}</span> : null}
        {model.errText ? <span className={A_ERR_CLASS}> · {model.errText}</span> : null}
      </span>
      {duration ? <span className={A_META_CLASS}>{duration}</span> : null}
    </>
  )
  if (!model.detail) {
    return <div className={A_ROW_CLASS}>{body}</div>
  }
  return (
    <details
      className={A_ROW_DETAIL_CLASS}
      open={open}
      onToggle={(event) => setOpen((event.target as HTMLDetailsElement).open)}
    >
      <summary className={A_ROW_CLASS}>{body}</summary>
      <div className={A_DETAIL_CLASS}>
        {model.detail.kind === 'markdown' ? (
          <ChatMarkdown text={model.detail.text} />
        ) : model.detail.kind === 'args' ? (
          <>
            {model.detail.args ? <p>参数：{model.detail.args}</p> : null}
            {model.detail.result ? <p>结果：{model.detail.result}</p> : null}
          </>
        ) : (
          // 聚合行展开 = 逐条平铺（不再二次聚合）
          <div className="my-0.5 flex flex-col gap-0.5">
            {model.detail.rows.map((row) => (
              <RowView key={row.key} model={modelOfGroup([row])} />
            ))}
          </div>
        )}
      </div>
    </details>
  )
}

/** 活动行列表：相邻同类聚合后逐行渲染（在途行始终单独成行）。 */
export function ActivityRows({ rows }: { rows: ActivityRow[] }) {
  if (rows.length === 0) return null
  return (
    <div className="my-0.5 flex flex-col gap-0.5">
      {groupActivities(rows).map((group) => (
        <RowView key={groupReactKey(group)} model={modelOfGroup(group)} />
      ))}
    </div>
  )
}

/**
 * 执行计划行（收口块）：「已更新待办清单」常驻一行，展开回看勾选清单。
 * 在途块的计划是流内活挂件（PlanList 直接呈现），不走这里。
 */
export function PlanRow({ plan }: { plan: PlanView }) {
  return (
    <details className={A_ROW_DETAIL_CLASS}>
      <summary className={A_ROW_CLASS}>
        <ListTodo className={A_ICON_CLASS} size={14} aria-hidden="true" />
        <span className={A_TEXT_CLASS}>
          已更新待办清单
          {plan.title ? <span className={A_ARGS_CLASS}> · {plan.title}</span> : null}
        </span>
      </summary>
      <div className={A_DETAIL_CLASS}>
        <PlanList title={plan.title} items={plan.items} />
      </div>
    </details>
  )
}
