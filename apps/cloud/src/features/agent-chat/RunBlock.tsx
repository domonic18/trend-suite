'use client'

import { MessageSquareText } from 'lucide-react'
import type { ReactNode } from 'react'
import { ActivityRows, PlanRow } from './ActivityRows'
import { PlanList } from './PlanList'
import { ChatMarkdown } from './ChatMarkdown'
import { QuestionCard } from './QuestionCard'
import type { ActivityRow, RunBlock, RunEntry } from './fold-events'
import { AnswerLine, clockOf, isSuperseded } from './cards'
import styles from './agent-chat.module.css'

// ---------------------------------------------------------------- 轮次块

type AnsweredBy = Map<string, { optionIndex: number; label: string; note: string | null }>

/** 块内「工作段」：连续的 plan / 活动行归成一段（在途块平铺呈现）。 */
type WorkSegment = {
  kind: 'work'
  plan: Extract<RunEntry, { kind: 'plan' }> | null
  rows: ActivityRow[]
}
/** 块内非活动条目（叙述 / 确认卡）：按时间序散落在流里。 */
type LooseEntry = Exclude<RunEntry, { kind: 'plan' } | { kind: 'activity' }>
type BlockSegment = WorkSegment | LooseEntry

function segmentOf(entries: RunEntry[]): BlockSegment[] {
  const segments: BlockSegment[] = []
  for (const entry of entries) {
    const last = segments[segments.length - 1]
    if (entry.kind === 'plan' || entry.kind === 'activity') {
      if (last && last.kind === 'work') {
        if (entry.kind === 'plan') last.plan = entry
        else last.rows.push(entry.row)
        continue
      }
      segments.push({
        kind: 'work',
        plan: entry.kind === 'plan' ? entry : null,
        rows: entry.kind === 'activity' ? [entry.row] : [],
      })
      continue
    }
    segments.push(entry)
  }
  return segments
}

export function RunBlockView({
  block,
  answeredBy,
  pendingAskId,
  answeringId,
  onAnswer,
  hint,
}: {
  block: RunBlock
  answeredBy: AnsweredBy
  pendingAskId: string | null
  answeringId: string | null
  onAnswer: (askId: string, optionIndex: number, note: string) => void
  /** 静默 ≥2.5s 时的定向提示；null = 保持「正在处理」。 */
  hint: string | null
}) {
  const open = block.ended === null
  const segments = segmentOf(block.entries)
  const ctx = {
    block,
    answeredBy,
    pendingAskId,
    answeringId,
    onAnswer,
  }
  // 收口块（有活动内容）：计划行 + 聚合活动行**常驻**在流里（主流 Agent 形态：
  // 「已读取方案 ›」「已查阅课程资料 3 次 ›」），中间叙述折成「过程叙述 N 条」
  // 一行可回看，终稿（最后一条叙述）与确认卡原样留在流里。没有活动内容的收
  // 口轮（纯对话回复）正文就是交付物，照常呈现。
  const hasWork = block.entries.some((entry) => entry.kind === 'plan' || entry.kind === 'activity')
  if (!open && hasWork) {
    const lastText = block.entries.reduce(
      (acc, entry, index) => (entry.kind === 'assistant' ? index : acc),
      -1,
    )
    const worked: RunEntry[] = []
    const outside: LooseEntry[] = []
    block.entries.forEach((entry, index) => {
      if (entry.kind === 'plan' || entry.kind === 'activity') worked.push(entry)
      else if (entry.kind === 'assistant' && index !== lastText) worked.push(entry)
      else outside.push(entry)
    })
    return (
      <div className="msg">
        <span className="m-av">A</span>
        <div className="m-body">
          <BlockMeta block={block} />
          <WorkedRows entries={worked} />
          {outside.map((entry, index) => renderEntry(entry, index, ctx))}
          <SettleLine block={block} />
        </div>
      </div>
    )
  }
  return (
    <div className="msg">
      <span className="m-av">A</span>
      <div className="m-body">
        <BlockMeta block={block} />
        {segments.map((segment, index) => {
          if (segment.kind !== 'work') {
            return renderEntry(segment, index, ctx)
          }
          // 在途块：计划前置（流内活挂件），「正在处理」转圈行在活动行之上。
          return (
            <div key={`work-${index}`}>
              {segment.plan ? (
                <PlanList title={segment.plan.plan.title} items={segment.plan.plan.items} />
              ) : null}
              {block.liveActive && index === segments.length - 1 ? (
                <div className={styles.working}>
                  <span className={styles.workingSpin} aria-hidden="true" />
                  {hint ?? '正在处理'}
                </div>
              ) : null}
              <ActivityRows rows={segment.rows} />
            </div>
          )
        })}
        {block.liveText ? (
          <div className="m-text">
            <p className={`streaming ${styles.liveText}`}>{block.liveText}</p>
          </div>
        ) : null}
        <SettleLine block={block} />
      </div>
    </div>
  )
}

/**
 * 收口块的收口语（run_ended.summary）：停止说明 / 失败的人话原因——note 不进
 * 对话流渲染后，这是教师看见「为什么停了」的唯一行。失败轮另补一句安抚
 * （产物已保留），节级事实（挂起原因与重试）由右栏工作区承载。
 */
function SettleLine({ block }: { block: RunBlock }) {
  if (!block.ended) return null
  return (
    <>
      {block.ended.summary ? (
        <div className={`${styles.settleLine} ${block.ended.outcome === 'failed' ? styles.settleErr : ''}`}>
          {block.ended.summary}
        </div>
      ) : null}
      {block.ended.outcome === 'failed' ? (
        <div className={styles.settleLine}>本轮已写入的产物已保留——可让 Agent 重试或继续</div>
      ) : null}
    </>
  )
}

function BlockMeta({ block }: { block: RunBlock }) {
  return (
    <div className="m-meta">
      制作 Agent
      {block.sectionTitle ? (
        <span className={styles.sectionTag} title={block.sectionTitle}>
          {block.sectionTitle}
        </span>
      ) : null}
      {' · '}
      {clockOf(block.startedAt)}
    </div>
  )
}

/**
 * 收口块的工作段：计划行 + 聚合活动行 + 过程叙述折叠行，常驻在流里。
 * 中间叙述（非终稿的 assistant 条目）合并为「过程叙述 N 条」一行——
 * 过程的话对教师是可回看的细节（展开逐条），默认收起保持安静。
 */
function WorkedRows({ entries }: { entries: RunEntry[] }) {
  const nodes: ReactNode[] = []
  const narrs: string[] = []
  let rows: ActivityRow[] = []
  const flush = (key: string) => {
    if (rows.length === 0) return
    nodes.push(<ActivityRows key={key} rows={rows} />)
    rows = []
  }
  for (const [index, entry] of entries.entries()) {
    if (entry.kind === 'activity') {
      rows.push(entry.row)
      continue
    }
    flush(`rows-${index}`)
    if (entry.kind === 'plan') {
      nodes.push(<PlanRow key={`plan-${index}`} plan={entry.plan} />)
    } else if (entry.kind === 'assistant') {
      narrs.push(entry.event.text)
    }
  }
  flush('rows-end')
  if (narrs.length > 0) {
    nodes.push(
      <details key="narr" className={styles.aRowDetail}>
        <summary className={styles.aRow}>
          <MessageSquareText className={styles.aIcon} size={14} aria-hidden="true" />
          <span className={styles.aText}>过程叙述 {narrs.length} 条</span>
        </summary>
        <div className={styles.aDetail}>
          {narrs.map((text, index) => (
            <div key={`narr-${index}`} className={styles.workedText}>
              <ChatMarkdown text={text} />
            </div>
          ))}
        </div>
      </details>,
    )
  }
  return <>{nodes}</>
}

function renderEntry(
  entry: LooseEntry,
  index: number,
  ctx: {
    block: RunBlock
    answeredBy: AnsweredBy
    pendingAskId: string | null
    answeringId: string | null
    onAnswer: (askId: string, optionIndex: number, note: string) => void
  },
) {
  switch (entry.kind) {
    case 'assistant':
      return (
        <div key={`a-${entry.event.id}`} className="m-text">
          <ChatMarkdown text={entry.event.text} />
        </div>
      )
    case 'ask': {
      const known = ctx.answeredBy.get(entry.event.id)
      const answered = known !== undefined
      return (
        <QuestionCard
          key={`ask-${entry.event.id}`}
          question={entry.event.question}
          options={entry.event.options}
          locked={answered}
          selectedIndex={answered ? known.optionIndex : null}
          selectedNote={answered ? known.note : null}
          answering={ctx.answeringId === entry.event.id}
          superseded={isSuperseded(entry.event, answered, ctx.pendingAskId)}
          pending={!answered && ctx.pendingAskId === entry.event.id}
          onAnswer={(optionIndex, note) => ctx.onAnswer(entry.event.id, optionIndex, note)}
        />
      )
    }
    case 'answer': {
      // 同块的确认卡已折叠成「历史提问 + 已选」：answer 行不重复渲染。
      const askInBlock = ctx.block.entries.some(
        (candidate) => candidate.kind === 'ask' && candidate.event.id === entry.event.askId,
      )
      if (askInBlock) return null
      return <AnswerLine key={`ans-${entry.event.id}`} event={entry.event} />
    }
    default:
      return null
  }
}
