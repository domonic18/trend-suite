'use client'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { MessageSquareText } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AgentEventView } from '@trend-suite/contracts'
import { ChatMarkdown } from './ChatMarkdown'
import { QuestionCard } from './QuestionCard'
import { PlanList } from './PlanList'
import { ActivityRows, PlanRow } from './ActivityRows'
import {
  answersOf,
  foldEvents,
  hasDialogue,
  type ActivityRow,
  type FoldItem,
  type RunBlock,
  type RunEntry,
} from './fold-events'
import { heartbeatText } from './status'
import { hintOf, liveSignature, SILENT_HINT_MS } from './tool-hints'
import { useChatScroll } from './useChatScroll'
import styles from './agent-chat.module.css'
import type { AgentStream } from './useAgentStream'

type AnsweredBy = Map<string, { optionIndex: number; label: string; note: string | null }>

/**
 * 「已被后续提问取代」只适用于模型中断卡（对应服务端 409 防过期）：
 * 审阅卡等 server 卡绑定确定性动作，无论后面来了几张新卡都可补答——
 * 两节并行各自发卡时，先到的那张不能被取代说明杀掉唯一入口。
 */
function isSuperseded(
  event: Extract<AgentEventView, { kind: 'ask' }>,
  answered: boolean,
  pendingAskId: string | null,
): boolean {
  return !answered && event.source === 'agent' && pendingAskId !== event.id
}

/**
 * 定向静默心跳（arch/08 §6）：live 在途但内容签名静默 ≥2.5s → 按当前在途
 * 工序给定向提示（产物完成后去哪）；有动静（流式正文/思考/工具收口）或
 * 未登记的短工序返回 null（保持「正在处理」）。1s 步进重渲染驱动计时。
 */
function useSilentHint(live: AgentStream['live'], active: boolean): string | null {
  const sig = liveSignature(live)
  const sinceRef = useRef(Date.now())
  const sigRef = useRef(sig)
  const [, setTick] = useState(0)
  useEffect(() => {
    if (sigRef.current !== sig) {
      sigRef.current = sig
      sinceRef.current = Date.now()
    }
  }, [sig])
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [active])
  if (!active || Date.now() - sinceRef.current < SILENT_HINT_MS) return null
  const running = live?.tools.filter((tool) => tool.status === 'running').at(-1)
  return running ? hintOf(running.label) : null
}

/**
 * 中置对话流（arch/08 v9 §6，主流 Agent 消息流形态）：头像 + 事件流
 * （fold(events) ⊕ live 推导）+ composer（Enter 发送、IME 保护、发送/停止
 * 合一——停止入口只在输入框）。
 *
 * 事件按 runId 折成 Assistant 轮次块：块内 = 执行计划（TODO 勾选清单）+
 * 活动行（思考 / 工具统一可折叠）+ 中间叙述 + 确认卡；收口块的活动行常驻在
 * 流里（同类聚合「已… N 次」，主流 Agent 形态），在途块带「正在处理」转圈行。
 * 系统留痕相邻折叠；挂起节就地重试。数据层由调用方持有（useAgentStream）
 * ——右栏以 lastSeq 联动重取。
 */
export function AgentChat({
  stream,
  userName,
  draftingLabel = null,
  emptyHint,
  emptyAction = null,
  quickChips = [],
  onRetryStep,
}: {
  id?: string
  stream: AgentStream
  userName: string
  /** 课程级队列任务在途时的文案（如「正在起草方案…」）；null = 无。 */
  draftingLabel?: string | null
  emptyHint: string
  /** 空态主行动（如方案页首次打开的「选择素材，开始制作」）；null = 无。 */
  emptyAction?: { label: string; description?: string; onClick: () => void } | null
  quickChips?: string[]
  /**
   * 挂起 / 失败节的「就地重试」入口：仍是**对话动作**——调用方把动作说给
   * Agent（工作流唯一性），本组件不另起执行点。缺省时不渲染重试按钮。
   */
  onRetryStep?: (sectionId: string) => void
}) {
  const { events, alive, pendingAskId, live, error, degraded, lastSeq, send, answer, stop } =
    stream
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [answeringId, setAnsweringId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const busy = alive || draftingLabel != null
  const silentHint = useSilentHint(live, live !== null)
  // 长线程不整屏渲染：默认只渲染最近 120 条事件，更早的按需展开。
  const [visibleCount, setVisibleCount] = useState(120)
  const visibleEvents = useMemo(
    () => (events.length > visibleCount ? events.slice(-visibleCount) : events),
    [events, visibleCount],
  )
  const hiddenCount = events.length - visibleEvents.length
  const items = useMemo(() => foldEvents(visibleEvents, live), [visibleEvents, live])
  // 线程里有没有「对话」（user/assistant/ask）——自动触发的生产只写系统
  // 留痕，此时仍显示引导语，告诉教师可以吩咐 Agent（停止/继续/重试）。
  const noDialogue = useMemo(() => !hasDialogue(events), [events])
  // 确认卡锁定与附言依据：answer 事件回指（全量事件算，不受渲染窗口影响）。
  const answeredBy = useMemo(() => answersOf(events), [events])

  const { contentRef, showToBottom, scrollToBottom } = useChatScroll({
    lastSeq,
    busy,
    pending: pendingAskId !== null,
  })

  function autoGrow() {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }

  async function submit(value: string) {
    if (!value || sending) return
    setSending(true)
    setActionError(null)
    try {
      await send(value)
      setText('')
      if (textareaRef.current) textareaRef.current.style.height = 'auto'
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setSending(false)
    }
  }

  async function stopRun() {
    setStopping(true)
    setActionError(null)
    try {
      await stop()
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setStopping(false)
    }
  }

  async function choose(askId: string, optionIndex: number, note: string) {
    setAnsweringId(askId)
    setActionError(null)
    try {
      await answer(askId, optionIndex, note || undefined)
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setAnsweringId(null)
    }
  }

  // 发送/停止二合一：agent 在途且输入为空 → 停止；否则发送
  const stopMode = busy && !text.trim()

  const askCard = (event: Extract<AgentEventView, { kind: 'ask' }>) => {
    const known = answeredBy.get(event.id)
    const answered = known !== undefined
    return (
      <QuestionCard
        question={event.question}
        options={event.options}
        locked={answered}
        selectedIndex={answered ? known.optionIndex : null}
        selectedNote={answered ? known.note : null}
        answering={answeringId === event.id}
        superseded={isSuperseded(event, answered, pendingAskId)}
        pending={!answered && pendingAskId === event.id}
        onAnswer={(optionIndex, note) => choose(event.id, optionIndex, note)}
      />
    )
  }

  const noteLine = (event: Extract<AgentEventView, { kind: 'note' }>) => (
    <div className={`ev ${event.level}`}>
      {event.text}
      {event.retryable && event.sectionId && onRetryStep ? (
        <button
          type="button"
          className={styles.noteRetry}
          disabled={busy || sending}
          onClick={() => onRetryStep(event.sectionId!)}
        >
          重试
        </button>
      ) : null}
    </div>
  )

  const assistantMeta = (event: AgentEventView, sectionTitle: string | null) => (
    <div className="m-meta">
      制作 Agent
      {sectionTitle ? (
        <span className={styles.sectionTag} title={sectionTitle}>
          {sectionTitle}
        </span>
      ) : null}
      {' · '}
      {clockOf(event.createdAt)}
    </div>
  )

  function renderItem(item: FoldItem, index: number) {
    switch (item.kind) {
      case 'user':
        return (
          <div key={item.event.id} className="msg user">
            <span className="m-av">师</span>
            <div className="m-body">
              {/* 页面动作合成的留痕（建课 / 选择素材 / 重新起草）标明来源——
                  与教师键入的消息长得一样，教师会以为是自己说的。 */}
              <div className="m-meta">
                {item.event.origin ? (
                  <>
                    页面操作 · <b>{item.event.origin}</b>
                  </>
                ) : (
                  userName
                )}
                {' · '}
                {clockOf(item.event.createdAt)}
              </div>
              <div className="m-text">
                <p>{item.event.text}</p>
              </div>
            </div>
          </div>
        )
      case 'run':
        // key 用块首事件位置：下标会随「展开更早的事件」整体位移。
        return (
          <RunBlockView
            key={`run-${item.block.runId}-${index}`}
            block={item.block}
            answeredBy={answeredBy}
            pendingAskId={pendingAskId}
            answeringId={answeringId}
            onAnswer={choose}
            onRetry={onRetryStep}
            retryDisabled={busy || sending}
            hint={silentHint}
          />
        )
      case 'assistant':
        return (
          <div key={item.event.id} className="msg">
            <span className="m-av">A</span>
            <div className="m-body">
              {assistantMeta(item.event, item.event.sectionTitle)}
              <div className="m-text">
                <ChatMarkdown text={item.event.text} />
              </div>
            </div>
          </div>
        )
      case 'ask':
        return (
          <div key={item.event.id} className="msg">
            <span className="m-av">A</span>
            <div className="m-body">
              {assistantMeta(item.event, item.event.sectionTitle)}
              {askCard(item.event)}
            </div>
          </div>
        )
      case 'answer':
        return <AnswerLine key={item.event.id} event={item.event} />
      case 'note':
        return <div key={item.event.id}>{noteLine(item.event)}</div>
      case 'notes':
        return (
          <NoteGroup key={`notes-${item.events[0]?.id ?? index}`} events={item.events} hasErr={item.hasErr} />
        )
      case 'divider':
        return (
          <div key={`div-${item.eventId}`} className={styles.phaseDivider}>
            <span>{item.label}</span>
          </div>
        )
      case 'summary':
        return <SummaryCard key={`sum-${item.event.id}`} event={item.event} />
    }
  }

  return (
    <aside className="agent-rail" aria-label="制作 Agent 对话">
      <div className="agent-head">
        <span className="agent-ava">制</span>
        <div className="agent-id">
          <b>制作 Agent</b>
        </div>
      </div>

      <div className="agent-body">
        <div className={styles.content} ref={contentRef}>
          {error ? (
            <Alert variant="destructive" className={`mb-2 ${degraded ? '' : styles.streamLost}`}>
              <AlertDescription>
                对话流{degraded ? '已降级为轮询' : '连接中断'}：{error}
              </AlertDescription>
            </Alert>
          ) : null}
          {noDialogue && !busy ? (
            <div className="agent-empty">
              {emptyAction ? (
                <button type="button" className="agent-empty-card" onClick={emptyAction.onClick}>
                  <span className="agent-empty-art" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
                      <path d="M7 4.5v15M17 4.5v15" strokeWidth="1.3" strokeDasharray="2 2.4" />
                      <path d="M10.6 9.6l3.6 2.4-3.6 2.4z" fill="currentColor" stroke="none" />
                    </svg>
                  </span>
                  <span className="agent-empty-title">{emptyAction.label}</span>
                  {emptyAction.description ? (
                    <span className="agent-empty-sub">{emptyAction.description}</span>
                  ) : null}
                </button>
              ) : null}
              <p>{emptyHint}</p>
            </div>
          ) : null}

          {hiddenCount > 0 ? (
            <button
              type="button"
              className={styles.moreHistory}
              onClick={() => setVisibleCount((prev) => prev + 200)}
            >
              展开更早的 {hiddenCount} 条
            </button>
          ) : null}

          {items.map(renderItem)}

          {/* live 没并进任何块（run_started 还没进窗口）时 fold 已补流尾块；
              既无事件也无 live 但任务在途（起草队列等），给一行心跳。 */}
          {!live && busy && items.length === 0 ? (
            <div className="msg">
              <span className="m-av">A</span>
              <div className="m-body">
                <div className="m-text">
                  <p className="streaming">{heartbeatText(draftingLabel)}</p>
                </div>
              </div>
            </div>
          ) : null}
          {actionError ? (
            <Alert variant="destructive" className="mb-2">
              <AlertDescription>{actionError}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      </div>

      {showToBottom ? (
        <button
          type="button"
          className={styles.toBottom}
          onClick={scrollToBottom}
          aria-label="回到底部"
        >
          ↓ 回到底部
        </button>
      ) : null}

      <div className="agent-foot">
        {quickChips.length > 0 ? (
          <div className="quick">
            {quickChips.map((chip) => (
              <button key={chip} type="button" onClick={() => void submit(chip)}>
                {chip}
              </button>
            ))}
          </div>
        ) : null}
        <div className={`composer ${styles.composerBox}`}>
          <textarea
            ref={textareaRef}
            value={text}
            maxLength={20000}
            rows={1}
            className={styles.composerInput}
            placeholder="与 Agent 对话：给目标与目录、改方案、问进度…（Enter 发送，Shift+Enter 换行）"
            onChange={(event) => {
              setText(event.target.value)
              autoGrow()
            }}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                event.nativeEvent.keyCode !== 229
              ) {
                event.preventDefault()
                void submit(text.trim())
              }
            }}
          />
          <div className="cr">
            <span className="grow" />
            {stopMode ? (
              <button
                type="button"
                className={styles.stopBtn}
                title="停止本轮回复"
                aria-label="停止本轮回复"
                onClick={() => void stopRun()}
                disabled={stopping}
              >
                <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                  <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />
                </svg>
              </button>
            ) : (
              <button
                type="button"
                className={styles.sendBtn}
                title="发送（当前任务结束后处理）"
                aria-label="发送"
                onClick={() => void submit(text.trim())}
                disabled={!text.trim() || sending}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <path
                    d="M12 19V6M6.5 11.5L12 6l5.5 5.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  )
}

// ---------------------------------------------------------------- 轮次块

/** 块内「工作段」：连续的 plan / 活动行归成一段（在途块平铺呈现）。 */
type WorkSegment = {
  kind: 'work'
  plan: Extract<RunEntry, { kind: 'plan' }> | null
  rows: ActivityRow[]
}
/** 块内非活动条目（叙述 / 确认卡 / 留痕）：按时间序散落在流里。 */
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

function RunBlockView({
  block,
  answeredBy,
  pendingAskId,
  answeringId,
  onAnswer,
  onRetry,
  retryDisabled,
  hint,
}: {
  block: RunBlock
  answeredBy: AnsweredBy
  pendingAskId: string | null
  answeringId: string | null
  onAnswer: (askId: string, optionIndex: number, note: string) => void
  onRetry: ((sectionId: string) => void) | undefined
  retryDisabled: boolean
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
    onRetry,
    retryDisabled,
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
          {block.ended?.outcome === 'failed' ? (
            <div className={styles.settleLine}>本轮已写入的产物已保留——可让 Agent 重试或继续</div>
          ) : null}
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
      </div>
    </div>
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
    onRetry: ((sectionId: string) => void) | undefined
    retryDisabled: boolean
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
    case 'note':
      return (
        <div key={`n-${entry.event.id}`} className={`ev ${entry.event.level}`}>
          {entry.event.text}
          {entry.event.retryable && entry.event.sectionId && ctx.onRetry ? (
            <button
              type="button"
              className={styles.noteRetry}
              disabled={ctx.retryDisabled}
              onClick={() => ctx.onRetry!(entry.event.sectionId!)}
            >
              重试
            </button>
          ) : null}
        </div>
      )
    default:
      return null
  }
}

// ---------------------------------------------------------------- 散件

function AnswerLine({ event }: { event: Extract<AgentEventView, { kind: 'answer' }> }) {
  return (
    <div className="ans">
      已选：<b>{event.label}</b>
      {event.note ? <span className={styles.ansNote}>（附言：{event.note}）</span> : null}
    </div>
  )
}

/** 本轮制作收尾（production_completed）：文案自带完成计数与挂起提示。 */
function SummaryCard({ event }: { event: Extract<AgentEventView, { kind: 'note' }> }) {
  const ok = event.level === 'ok'
  return (
    <div className={`${styles.stepCard} ${ok ? styles.stepCardDone : styles.stepCardErr}`}>
      <div className={styles.stepCardHead}>
        <span className={`${styles.stepStateIcon} ${ok ? styles.stepStateOk : ''}`} aria-hidden="true">
          {ok ? '✓' : '⏸'}
        </span>
        <span>{event.text}</span>
      </div>
    </div>
  )
}

function NoteGroup({
  events,
  hasErr,
}: {
  events: Extract<AgentEventView, { kind: 'note' }>[]
  hasErr: boolean
}) {
  if (events.length === 1) {
    const event = events[0]!
    return <div className={`ev ${event.level}`}>{event.text}</div>
  }
  // 大组（重试循环可产生几十条）即使含失败也默认折叠——摘要行已标红，
  // 展开是用户的选择；小组含失败仍默认展开（失败不静默）。
  const openByDefault = hasErr && events.length <= 6
  return (
    <details className={`${styles.evGroup} ${hasErr ? styles.evGroupOpen : ''}`} open={openByDefault}>
      <summary className={styles.evSummary}>
        <span className={styles.evCount}>{events.length} 条系统留痕</span>
        {hasErr ? <span className={styles.evErrTag}>含异常</span> : null}
      </summary>
      {events.map((event) => (
        <div key={event.id} className={`ev ${event.level}`}>
          {event.text}
        </div>
      ))}
    </details>
  )
}

function clockOf(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
