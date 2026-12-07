'use client'

import { useState } from 'react'
import { ChatMarkdown } from './ChatMarkdown'
import { formatDuration, type ActivityRow, type PlanView } from './fold-events'
import { PlanList } from './PlanList'
import styles from './agent-chat.module.css'

/**
 * 活动行（arch/08 §6，主流 Agent 消息流形态）：思考 / 读取 / 写入 / 动作统一为
 * **常驻**可折叠行——行 = 状态框（进行中=转圈、完成=✓、失败=✕）+ 人话标签
 * （完成态「已…」）+ 摘要 + 尾部折叠箭头；展开显示内容详情（思考文本 / 调用
 * 参数与结果摘要）。相邻同类行聚合成「已… N 次」（展开看逐条），在途的那一行
 * 单独成行、收口后再并进聚合——不存在收口时整段折走的胶囊。
 * 原始 JSON 与内部工具名不出现：label / argsSummary / resultSummary 都是
 * 服务端算好的教师口径。
 */

/** 行的展开内容：思考文本 / 工具参数与结果 / 逐条活动行。 */
type RowDetail = { kind: 'markdown'; text: string } | { kind: 'args'; args: string | null; result: string | null } | { kind: 'rows'; rows: ActivityRow[] }

type RowModel = {
  key: string
  label: string
  /** 行内摘要（工具参数，如「· 3 个文件」）。 */
  argsSummary: string | null
  /** 失败说明：单条失败带原因，聚合带「k 次失败」。 */
  errText: string | null
  status: ActivityRow['status']
  /** 聚合行的合计耗时（单条不显示——参考形态的行尾不带时间）。 */
  durationMs: number | null
  detail: RowDetail | null
}

/** 聚合键：思考一行一族，工具按人话标签归族；在途行独占一族。 */
function groupKey(row: ActivityRow): string {
  if (row.status === 'running') return `live:${row.key}`
  return row.kind === 'thinking' ? 'thinking' : `tool:${row.label}`
}

function modelOfGroup(rows: ActivityRow[]): RowModel {
  const first = rows[0]!
  if (first.status === 'running') {
    return {
      key: first.key,
      label: first.label,
      argsSummary: first.argsSummary,
      errText: null,
      status: 'running',
      durationMs: null,
      detail:
        first.kind === 'thinking'
          ? { kind: 'markdown', text: first.detail ?? '' }
          : { kind: 'args', args: first.argsSummary, result: first.resultSummary },
    }
  }
  const fails = rows.filter((row) => row.status === 'err')
  const durationMs = rows.reduce((sum, row) => sum + (row.durationMs ?? 0), 0)
  if (rows.length === 1) {
    const expandable =
      first.kind === 'thinking'
        ? (first.detail ?? '').length > 0
        : (first.argsSummary ?? first.resultSummary) != null
    return {
      key: first.key,
      label: `已${first.label}`,
      argsSummary: first.kind === 'tool' ? first.argsSummary : null,
      errText: first.status === 'err' ? first.resultSummary ?? null : null,
      status: first.status,
      durationMs: null,
      detail: expandable
        ? first.kind === 'thinking'
          ? { kind: 'markdown', text: first.detail ?? '' }
          : { kind: 'args', args: first.argsSummary, result: first.resultSummary }
        : null,
    }
  }
  // 思考行各带秒数（思考 3 秒 / 思考 5 秒），聚合成「已思考 N 次」+ 合计耗时
  const base = first.kind === 'thinking' ? '已思考' : `已${first.label}`
  return {
    key: `group:${first.key}`,
    label: `${base} ${rows.length} 次`,
    argsSummary: null,
    errText: fails.length > 0 ? `${fails.length} 次失败` : null,
    status: fails.length > 0 ? 'err' : 'ok',
    durationMs,
    detail: { kind: 'rows', rows },
  }
}

function RowView({ model }: { model: RowModel }) {
  const [open, setOpen] = useState(false)
  const running = model.status === 'running'
  const body = (
    <>
      <span
        className={`${styles.aIcon} ${running ? styles.aIconRun : ''} ${model.status === 'err' ? styles.aIconErr : ''}`}
        aria-hidden="true"
      />
      <span className={`${styles.aText} ${running ? styles.aTextCur : ''}`}>
        {model.label}
        {model.argsSummary ? <span className={styles.aArgs}> · {model.argsSummary}</span> : null}
        {model.errText ? <span className={styles.aErr}> · {model.errText}</span> : null}
      </span>
      {model.durationMs ? <span className={styles.aMeta}>{formatDuration(model.durationMs)}</span> : null}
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
  const groups: ActivityRow[][] = []
  for (const row of rows) {
    const last = groups[groups.length - 1]
    if (last && groupKey(last[0]!) === groupKey(row)) last.push(row)
    else groups.push([row])
  }
  return (
    <div className={styles.aList}>
      {groups.map((group) => (
        <RowView key={modelKeyOf(group)} model={modelOfGroup(group)} />
      ))}
    </div>
  )
}

function modelKeyOf(group: ActivityRow[]): string {
  return group.length === 1 ? group[0]!.key : `group:${group[0]!.key}`
}

/**
 * 执行计划行（收口块）：「已更新待办清单」常驻一行，展开回看勾选清单。
 * 在途块的计划是流内活挂件（PlanList 直接呈现），不走这里。
 */
export function PlanRow({ plan }: { plan: PlanView }) {
  return (
    <details className={styles.aRowDetail}>
      <summary className={styles.aRow}>
        <span className={styles.aIcon} aria-hidden="true" />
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
