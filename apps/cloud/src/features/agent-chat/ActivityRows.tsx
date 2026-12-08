'use client'

import { Brain, FilePen, FolderSearch, ListTodo, Search, Wrench, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { ChatMarkdown } from './ChatMarkdown'
import { groupActivities, groupDurationText, groupReactKey, modelOfGroup, type RowModel } from './group-activities'
import { type ActivityRow, type PlanView } from './fold-events'
import { PlanList } from './PlanList'
import styles from './agent-chat.module.css'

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

function RowView({ model }: { model: RowModel }) {
  const [open, setOpen] = useState(false)
  const running = model.status === 'running'
  const Icon = iconOf(model)
  const duration = groupDurationText(model)
  const body = (
    <>
      <Icon
        className={`${styles.aIcon} ${running ? styles.aIconRun : ''} ${model.status === 'err' ? styles.aIconErr : ''}`}
        size={14}
        aria-hidden="true"
      />
      <span className={`${styles.aText} ${running ? styles.aTextCur : ''}`}>
        {model.label}
        {model.argsSummary ? <span className={styles.aArgs}> · {model.argsSummary}</span> : null}
        {model.errText ? <span className={styles.aErr}> · {model.errText}</span> : null}
      </span>
      {duration ? <span className={styles.aMeta}>{duration}</span> : null}
    </>
  )
  if (!model.detail) {
    return <div className={styles.aRow}>{body}</div>
  }
  return (
    <details
      className={styles.aRowDetail}
      open={open}
      onToggle={(event) => setOpen((event.target as HTMLDetailsElement).open)}
    >
      <summary className={styles.aRow}>{body}</summary>
      <div className={styles.aDetail}>
        {model.detail.kind === 'markdown' ? (
          <ChatMarkdown text={model.detail.text} />
        ) : model.detail.kind === 'args' ? (
          <>
            {model.detail.args ? <p>参数：{model.detail.args}</p> : null}
            {model.detail.result ? <p>结果：{model.detail.result}</p> : null}
          </>
        ) : (
          // 聚合行展开 = 逐条平铺（不再二次聚合）
          <div className={styles.aList}>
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
    <div className={styles.aList}>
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
    <details className={styles.aRowDetail}>
      <summary className={styles.aRow}>
        <ListTodo className={styles.aIcon} size={14} aria-hidden="true" />
        <span className={styles.aText}>
          已更新待办清单
          {plan.title ? <span className={styles.aArgs}> · {plan.title}</span> : null}
        </span>
      </summary>
      <div className={styles.aDetail}>
        <PlanList title={plan.title} items={plan.items} />
      </div>
    </details>
  )
}
