'use client'

import { Alert, AlertDescription } from '@/components/ui/alert'

import { useEffect, useMemo, useRef, useState } from 'react'
import { productionStepLabel, type AgentMessageView } from '@trend-suite/contracts'
import { ChatMarkdown } from './ChatMarkdown'
import { QuestionCard } from './QuestionCard'
import { TodoPanel } from './TodoPanel'
import { ToolRows } from './ToolRows'
import { foldChatItems, latestTodo, runningSteps, type ChatItem } from './foldMessages'
import { STATUS_TEXT, chatStatusOf, heartbeatText, type ChatStatus } from './status'
import { useChatScroll } from './useChatScroll'
import styles from './agent-chat.module.css'
import type { AgentStream } from './useAgentStream'

/**
 * 状态 → 徽章类名（显式映射）：CSS Module 的动态 key 取不到就是 undefined，
 * 徽章会带上一截 "undefined" 的类名——且新加状态时不会有人发现少了样式。
 */
const BADGE_CLASS: Record<ChatStatus, string> = {
  running: styles.badge_running ?? '',
  waiting: styles.badge_waiting ?? '',
  idle: styles.badge_idle ?? '',
  stopped: styles.badge_stopped ?? '',
  failed: styles.badge_failed ?? '',
}

/**
 * 中置对话流（arch/08 §6，对齐 SasanImmersive RunWorkspace/transcript）：
 * 面包屑 + 状态徽章 + 页首 TODO 面板 + 消息流（markdown、事件折叠、确认卡）
 * + 快捷指令 + composer（Enter 发送、IME 保护、发送/停止合一）。
 * 滚动跟随三件套：贴底才跟随、上翻不抢、待答卡定向滚动。
 * 数据层由调用方持有（useAgentStream）——右栏以 lastSeq 联动重取。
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
   * 步失败卡/小结卡的「就地重试」入口：仍是**对话动作**——调用方把
   * retrySectionMessage 说给 Agent（arch/08 §4.1 工作流唯一性），本组件
   * 不另起执行点。缺省时不渲染重试按钮（方案页无此动作）。
   */
  onRetryStep?: (sectionId: string) => void
}) {
  const { messages, agentBusy, pendingQuestionId, live, error, degraded, lastSeq, send, answer, stop } =
    stream
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [answeringId, setAnsweringId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const busy = agentBusy || draftingLabel != null
  const status = chatStatusOf({
    agentBusy,
    drafting: draftingLabel != null,
    pendingQuestionId,
    messages,
  })
  // 长线程不整屏渲染：默认只渲染最近 120 条，更早的按需展开（arch/08 §6）。
  const [visibleCount, setVisibleCount] = useState(120)
  const visibleMessages = useMemo(
    () => (messages.length > visibleCount ? messages.slice(-visibleCount) : messages),
    [messages, visibleCount],
  )
  const hiddenCount = messages.length - visibleMessages.length
  const items = useMemo(() => foldChatItems(visibleMessages), [visibleMessages])
  // 线程里有没有「对话」（user/assistant/question）——自动触发的生产只写
  // 系统事件，此时仍显示引导语，告诉教师可以吩咐 Agent（停止/继续/重试）。
  const hasNoDialogue = useMemo(
    () => !messages.some((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'question'),
    [messages],
  )
  const todo = useMemo(() => latestTodo(messages), [messages])

  // 流尾实时块（arch/08 §6）：从**全量** messages 推导还在跑的步（120 条窗口
  // 会把边缘 running 裁掉）。节间并行上限 3（arch/05 §6 MAX_SECTIONS_PARALLEL）。
  const liveSteps = useMemo(() => runningSteps(messages).slice(0, 3), [messages])
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (liveSteps.length === 0) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [liveSteps.length])

  const { contentRef, showToBottom, scrollToBottom } = useChatScroll({
    lastSeq,
    busy,
    pending: pendingQuestionId !== null,
  })

  // 确认卡锁定与附言依据：answer 行回指
  const answeredBy = useMemo(() => {
    const index = new Map<string, { optionIndex: number; note: string | null }>()
    for (const message of messages) {
      if (message.role === 'answer') {
        index.set(message.questionMessageId, {
          optionIndex: message.optionIndex,
          note: message.note ?? null,
        })
      }
    }
    return index
  }, [messages])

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

  async function choose(messageId: string, optionIndex: number, note: string) {
    setAnsweringId(messageId)
    setActionError(null)
    try {
      await answer(messageId, optionIndex, note || undefined)
    } catch (err) {
      setActionError((err as Error).message)
    } finally {
      setAnsweringId(null)
    }
  }

  // 发送/停止二合一：agent 在途且输入为空 → 停止；否则发送
  const stopMode = busy && !text.trim()

  return (
    <aside className="agent-rail" aria-label="制作 Agent 对话">
      <div className="agent-head">
        <span className="agent-ava">制</span>
        <div className="agent-id">
          <b>制作 Agent</b>
        </div>
        <span className={`${styles.badge} ${BADGE_CLASS[status]}`}>
          <i className="dot-run" aria-hidden="true" />
          {STATUS_TEXT[status]}
        </span>
      </div>

      <TodoPanel todo={todo} />

      <div className="agent-body">
        <div className={styles.content} ref={contentRef}>
          {error ? (
            <Alert variant="destructive" className={`mb-2 ${degraded ? '' : styles.streamLost}`}>
              <AlertDescription>
                对话流{degraded ? '已降级为轮询' : '连接中断'}：{error}
              </AlertDescription>
            </Alert>
          ) : null}
          {hasNoDialogue && !busy ? (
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

          {items.map((item) => {
            switch (item.kind) {
              case 'events':
                // key 用组内首条消息 id：下标会随「展开更早的消息」整体位移，
                // 教师展开的事件组会被 React 重建而收起。
                return (
                  <EventGroup key={`ev-${item.events[0]?.id ?? 'empty'}`} events={item.events} hasErr={item.hasErr} />
                )
              case 'divider':
                return (
                  <div key={`div-${item.messageId}`} className={styles.phaseDivider}>
                    <span>{item.label}</span>
                  </div>
                )
              case 'stepCard':
                return <StepCard key={`step-${item.key}-${item.attempt}`} item={item} onRetry={onRetryStep} retryDisabled={busy || sending} />
              case 'summaryCard':
                return <SummaryCard key={`sum-${item.message.id}`} item={item} onRetry={onRetryStep} retryDisabled={busy || sending} />
              default:
                return (
                  <MessageRow
                    key={item.message.id}
                    message={item.message}
                    userName={userName}
                    answeredBy={answeredBy}
                    pendingQuestionId={pendingQuestionId}
                    answering={answeringId === item.message.id}
                    onAnswer={choose}
                  />
                )
            }
          })}

          {/* 流尾实时块：还在跑的步逐行计时（节间并行至多 3 行）；无在跑步时
              回退心跳气泡。它在消息流之后，不参与 foldChatItems。 */}
          {!live && liveSteps.length > 0 ? (
            <div className={styles.liveSteps}>
              <div className={styles.liveStepsTitle}>正在进行</div>
              {liveSteps.map((step) => (
                <div key={`${step.sectionId}-${step.step}`} className={styles.liveRow}>
                  <span className={styles.livePulse} aria-hidden="true" />
                  <span className={styles.liveRowText}>
                    {step.sectionTitle ?? step.sectionId} · 第 {step.step} 步「
                    {productionStepLabel(step.step)}」
                  </span>
                  <span className={styles.liveElapsed}>{elapsedOf(step.since, now)}</span>
                </div>
              ))}
            </div>
          ) : null}

          {/* 进行中轮次（arch/08 §3）：正文逐字出现、工具行先「进行中」后变「完成」、
              思考折叠成「思考中…」。它在消息流之后，不参与 foldChatItems——
              否则会被 120 条切片裁掉，还会打乱事件组折叠。 */}
          {live ? (
            <div className="msg">
              <span className="m-av">A</span>
              <div className="m-body">
                {live.thinking ? (
                  <details className={styles.think}>
                    <summary className={styles.thinkSummary}>
                      <span className={styles.livePulse} aria-hidden="true" />
                      思考中…
                    </summary>
                  </details>
                ) : null}
                {live.text ? (
                  <div className="m-text">
                    <p className={`streaming ${styles.liveText}`}>{live.text}</p>
                  </div>
                ) : null}
                <ToolRows tools={live.tools} />
              </div>
            </div>
          ) : busy && liveSteps.length === 0 ? (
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

/** 步运行时长（实时块）：m分s秒；时刻无效给空串。 */
function elapsedOf(since: Date, now: number): string {
  const start = since.getTime()
  if (Number.isNaN(start)) return ''
  const seconds = Math.max(0, Math.floor((now - start) / 1000))
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return m > 0 ? `已 ${m}m ${s}s` : `已 ${s}s`
}

/**
 * 事件 detail 的正文尾巴（去掉「节标题 · 第 N 步「标签」+ 状态词」前缀）：
 * 事件文案由服务端按固定格式拼（engine.ts），卡头已展示节/步，正文只留
 * 产物摘要 / 模型调用统计。格式变了的旧事件原样展示。
 */
function detailTail(detail: string | null, sectionTitle: string | null, step: number): string {
  if (!detail) return ''
  const label = productionStepLabel(step)
  let text = detail
  const prefix = `${sectionTitle ?? ''} · 第 ${step} 步「${label}」`
  if (text.startsWith(prefix)) text = text.slice(prefix.length)
  text = text.replace(/^(完成|开始|失败，回灌重写|挂起待人工)/, '')
  return text.replace(/^[：:\s·]+/, '').trim()
}

type StepCardItem = Extract<ChatItem, { kind: 'stepCard' }>
type SummaryCardItem = Extract<ChatItem, { kind: 'summaryCard' }>

/** 步活动卡（arch/08 §6）：一次尝试一张，状态图标 + done 产物摘要 + 模型调用脚注。 */
function StepCard({
  item,
  onRetry,
  retryDisabled,
}: {
  item: StepCardItem
  onRetry: ((sectionId: string) => void) | undefined
  retryDisabled: boolean
}) {
  const label = productionStepLabel(item.step)
  // 失败的尝试在后续成功时折叠成一行弱化标记；仍可展开看当时的事件。
  if (item.superseded) {
    return (
      <details className={`${styles.stepCard} ${styles.stepCardMuted}`}>
        <summary className={styles.stepCardHead}>
          <span className={styles.stepStateIcon} aria-hidden="true">↻</span>
          <span>
            第 {item.attempt + 1} 次尝试失败，已重试
          </span>
        </summary>
        {item.events.map((event) =>
          event.role === 'event' ? (
            <div key={event.id} className={`ev ${event.level}`}>
              {event.detail ?? event.kind}
            </div>
          ) : null,
        )}
      </details>
    )
  }

  const state = item.state
  const running = state === 'running'
  const manual = state === 'pending_manual'
  const failed = state === 'failed'
  const stateText = running ? '进行中' : state === 'done' ? '完成' : failed ? '失败，回灌重写' : '挂起待人工'
  // done 事件的产物摘要（「课件 2 份」等）作卡身正文；running 无摘要。
  const lastStatus = [...item.events].reverse().find((event) => event.role === 'event')
  const body = state === 'done' ? detailTail(lastStatus?.detail ?? null, item.sectionTitle, item.step) : ''
  const calls = item.events
    .filter((event) => event.role === 'event' && event.kind === 'model_call')
    .map((event) => detailTail(event.role === 'event' ? (event.detail ?? '') : '', item.sectionTitle, item.step))
    .filter((text) => text.length > 0)

  return (
    <div
      className={`${styles.stepCard} ${manual || failed ? styles.stepCardErr : ''} ${running ? styles.stepCardRunning : ''}`}
    >
      <div className={styles.stepCardHead}>
        {running ? (
          <span className={styles.livePulse} aria-hidden="true" />
        ) : (
          <span className={`${styles.stepStateIcon} ${state === 'done' ? styles.stepStateOk : ''}`} aria-hidden="true">
            {state === 'done' ? '✓' : manual ? '⏸' : '↻'}
          </span>
        )}
        <span>
          第 {item.step} 步「{label}」
        </span>
        {item.sectionTitle ? <span className={styles.stepCardSection}>{item.sectionTitle}</span> : null}
        <span className={`${styles.stepCardState} ${manual || failed ? styles.stepCardStateErr : ''}`}>
          {stateText}
        </span>
      </div>
      {body ? <div className={styles.stepCardBody}>{body}</div> : null}
      {calls.map((text, index) => (
        <div key={index} className={styles.stepFoot}>
          {text}
        </div>
      ))}
      {manual && onRetry ? (
        <button
          type="button"
          className={styles.stepRetry}
          disabled={retryDisabled}
          onClick={() => onRetry(item.sectionId)}
        >
          重试这一节
        </button>
      ) : null}
    </div>
  )
}

/** 本轮小结卡（production_completed）：完成计数 + 挂起节逐行重试入口。 */
function SummaryCard({
  item,
  onRetry,
  retryDisabled,
}: {
  item: SummaryCardItem
  onRetry: ((sectionId: string) => void) | undefined
  retryDisabled: boolean
}) {
  const allDone = item.suspended.length === 0
  return (
    <div className={`${styles.stepCard} ${allDone ? styles.stepCardDone : styles.stepCardErr}`}>
      <div className={styles.stepCardHead}>
        <span className={`${styles.stepStateIcon} ${allDone ? styles.stepStateOk : ''}`} aria-hidden="true">
          {allDone ? '✓' : '⏸'}
        </span>
        <span>
          本轮制作收尾
          {item.completed != null && item.total != null ? `：${item.completed}/${item.total} 节完成` : ''}
        </span>
        {allDone ? <span className={styles.stepCardState}>全部完成</span> : null}
      </div>
      {item.suspended.map((section) => (
        <div key={section.sectionId} className={styles.summaryRow}>
          <span className={styles.summaryRowText}>{section.title ?? section.sectionId} 挂起待人工</span>
          {onRetry ? (
            <button
              type="button"
              className={styles.stepRetry}
              disabled={retryDisabled}
              onClick={() => onRetry(section.sectionId)}
            >
              重试
            </button>
          ) : null}
        </div>
      ))}
    </div>
  )
}

function EventGroup({
  events,
  hasErr,
}: {
  events: AgentMessageView[]
  hasErr: boolean
}) {
  if (events.length === 1) {
    const event = events[0]!
    return (
      <div className={`ev ${event.role === 'event' ? event.level : 'info'}`}>
        {event.role === 'event' ? (event.detail ?? event.kind) : ''}
      </div>
    )
  }
  // 大组（重试循环可产生几十条）即使含失败也默认折叠——摘要行已标红，
  // 展开是用户的选择；小组含失败仍默认展开（失败不静默）。
  const openByDefault = hasErr && events.length <= 6
  return (
    <details className={`${styles.evGroup} ${hasErr ? styles.evGroupOpen : ''}`} open={openByDefault}>
      <summary className={styles.evSummary}>
        <span className={styles.evCount}>{events.length} 条系统事件</span>
        {hasErr ? <span className={styles.evErrTag}>含失败</span> : null}
      </summary>
      {events.map((event) =>
        event.role === 'event' ? (
          <div key={event.id} className={`ev ${event.level}`}>
            {event.detail ?? event.kind}
          </div>
        ) : null,
      )}
    </details>
  )
}

function clockOf(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function MessageRow({
  message,
  userName,
  answeredBy,
  pendingQuestionId,
  answering,
  onAnswer,
}: {
  message: AgentMessageView
  userName: string
  answeredBy: Map<string, { optionIndex: number; note: string | null }>
  pendingQuestionId: string | null
  answering: boolean
  onAnswer: (messageId: string, optionIndex: number, note: string) => void
}) {
  switch (message.role) {
    case 'user':
      return (
        <div className="msg user">
          <span className="m-av">师</span>
          <div className="m-body">
            <div className="m-meta">{userName} · {clockOf(message.createdAt)}</div>
            <div className="m-text">
              <p>{message.text}</p>
            </div>
          </div>
        </div>
      )
    case 'assistant':
      // 空回复占位（无正文无思考无工具）不渲染——它只是服务端消费输入的记号，
      // 对教师可见的是那条「本轮模型没有产出回复」的系统事件。
      if (!message.text && !message.thinking && message.tools.length === 0) return null
      return (
        <div className="msg">
          <span className="m-av">A</span>
          <div className="m-body">
            <div className="m-meta">制作 Agent · {clockOf(message.createdAt)}</div>
            {message.thinking ? (
              <details className={styles.think}>
                <summary className={styles.thinkSummary}>思考过程</summary>
                <div className={styles.thinkBody}>
                  <ChatMarkdown text={message.thinking} />
                </div>
              </details>
            ) : null}
            {message.text ? (
              <div className="m-text">
                <ChatMarkdown text={message.text} />
              </div>
            ) : null}
            <ToolRows tools={message.tools} />
          </div>
        </div>
      )
    case 'question': {
      const known = answeredBy.get(message.id)
      const answeredIndex = message.question.answeredIndex ?? known?.optionIndex ?? null
      return (
        <div className="msg">
          <span className="m-av">A</span>
          <div className="m-body">
            <QuestionCard
              question={message.question.text}
              options={message.question.options}
              locked={answeredIndex !== null}
              selectedIndex={answeredIndex}
              selectedNote={answeredIndex !== null ? (known?.note ?? null) : null}
              answering={answering}
              superseded={answeredIndex === null && pendingQuestionId !== message.id}
              pending={answeredIndex === null && pendingQuestionId === message.id}
              onAnswer={(optionIndex, note) => onAnswer(message.id, optionIndex, note)}
            />
          </div>
        </div>
      )
    }
    case 'answer':
      return (
        <div className="ans">
          已选：<b>{message.label}</b>
          {message.note ? <span className={styles.ansNote}>（附言：{message.note}）</span> : null}
        </div>
      )
    case 'todo':
      return null // TodoPanel 渲染最新一份
    case 'event':
      return (
        <div className={`ev ${message.level}`}>{message.detail ?? message.kind}</div>
      )
  }
}
