'use client'

import { useState } from 'react'
import { ChatMarkdown } from './ChatMarkdown'
import { formatDuration, type ActivityRow } from './fold-events'
import styles from './agent-chat.module.css'

/**
 * 活动行（arch/08 v9 §6，Codex 形态）：思考 / 读取 / 检索 / 写入 / 动作统一为
 * 可折叠行——行 = 折叠箭头 + 状态框（进行中=转圈、完成=✓、失败=✕，样式见
 * module 的 aIcon 组）+ 人话标签 + 耗时；展开显示内容详情（思考文本 / 调用
 * 参数与结果摘要）。原始 JSON 与内部工具名不出现：label / argsSummary /
 * resultSummary 都是服务端算好的教师口径。
 */

function ActivityRowView({ row }: { row: ActivityRow }) {
  const [open, setOpen] = useState(false)
  const expandable =
    row.kind === 'thinking' ? (row.detail ?? '').length > 0 : (row.argsSummary ?? row.resultSummary) != null
  const meta =
    row.status === 'running'
      ? '进行中'
      : row.durationMs != null && row.durationMs > 0
        ? formatDuration(row.durationMs)
        : ''
  const body = (
    <>
      <span className={styles.aChev} aria-hidden="true" />
      <span className={`${styles.aIcon} ${row.status === 'running' ? styles.aIconRun : ''} ${row.status === 'err' ? styles.aIconErr : ''}`} aria-hidden="true" />
      <span className={`${styles.aText} ${row.status === 'running' ? styles.aTextCur : ''}`}>
        {row.label}
        {row.kind === 'tool' && row.argsSummary ? <span className={styles.aArgs}> · {row.argsSummary}</span> : null}
        {row.status === 'err' && row.resultSummary ? <span className={styles.aErr}> · {row.resultSummary}</span> : null}
      </span>
      {meta ? <span className={styles.aMeta}>{meta}</span> : null}
    </>
  )
  if (!expandable) {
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
        {row.kind === 'thinking' ? (
          <ChatMarkdown text={row.detail ?? ''} />
        ) : (
          <>
            {row.argsSummary ? <p>参数：{row.argsSummary}</p> : null}
            {row.resultSummary ? <p>结果：{row.resultSummary}</p> : null}
          </>
        )}
      </div>
    </details>
  )
}

export function ActivityRows({ rows }: { rows: ActivityRow[] }) {
  if (rows.length === 0) return null
  return (
    <div className={styles.aList}>
      {rows.map((row) => (
        <ActivityRowView key={row.key} row={row} />
      ))}
    </div>
  )
}
