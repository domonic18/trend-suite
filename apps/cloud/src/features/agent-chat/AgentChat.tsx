'use client'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { useMemo, useRef, useState } from 'react'
import { agentLimits, type AgentEventView } from '@trend-suite/contracts'
import { TOUCH_INPUT_QUERY } from '@/lib/breakpoints'
import { useMediaQuery } from '@/lib/use-media-query'
import { ChatMarkdown } from './ChatMarkdown'
import { PlanList } from './PlanList'
import { QuestionCard } from './QuestionCard'
import { answersOf, foldEvents, hasDialogue, windowEvents, type FoldItem } from './fold-events'
import { heartbeatText } from './status'
import { useSilentHint } from './useSilentHint'
import { useChatScroll } from './useChatScroll'
import { RunBlockView } from './RunBlock'
import { AnswerLine, clockOf, isSuperseded, SummaryCard } from './cards'
import styles from './agent-chat.module.css'
import type { AgentStream } from './useAgentStream'

/** 长线程不整屏渲染：默认只渲染最近一窗，更早的按「展开更早」放开。 */
const VISIBLE_EVENT_WINDOW = 120
const EXPAND_EVENT_STEP = 200
/** composer 自动增高的上限（超出转内部滚动）。 */
const COMPOSER_MAX_HEIGHT_PX = 160

/**
 * 中置对话流（arch/08 v9 §6，主流 Agent 消息流形态）：头像 + 事件流
 * （fold(events) ⊕ live 推导）+ composer（Enter 发送、IME 保护、发送/停止
 * 合一——停止入口只在输入框）。
 *
 * 事件按 runId 折成 Assistant 轮次块：块内 = 待办清单（TODO 勾选清单）+
 * 活动行（思考 / 工具统一可折叠）+ 中间叙述 + 确认卡；收口块的活动行常驻在
 * 流里（同类聚合「已… N 次」，主流 Agent 形态），在途块带「正在处理」转圈行。
 * note 是审计事件不进渲染；停止/失败的说明走 run_ended.summary 收口语。
 * 数据层由调用方持有（useAgentStream）——右栏以 lastSeq 联动重取。
 */
export function AgentChat({
  stream,
  userName,
  draftingLabel = null,
  emptyHint,
  emptyAction = null,
  stopTitle,
}: {
  id?: string
  stream: AgentStream
  userName: string
  /** 课程级队列任务在途时的文案（如「正在起草方案…」）；null = 无。 */
  draftingLabel?: string | null
  emptyHint: string
  /** 空态主行动（如方案页首次打开的「选择素材，开始制作」）；null = 无。 */
  emptyAction?: { label: string; description?: string; onClick: () => void } | null
  /** 停止键说明：制作台传「停止制作…」，默认是对话回复的「停止本轮回复」。 */
  stopTitle?: string
}) {
  const { events, alive, pendingAskId, live, error, degraded, lastSeq, send, answer, stop } =
    stream
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [answeringId, setAnsweringId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const stopLabel = stopTitle ?? '停止本轮回复'
  // 触屏（无 hover + 粗指针）：Enter=换行、发送只走按钮——软键盘没有可靠的 Shift 组合键。
  const touchInput = useMediaQuery(TOUCH_INPUT_QUERY) ?? false

  const busy = alive || draftingLabel != null
  const silentHint = useSilentHint(live, live !== null)
  const [visibleCount, setVisibleCount] = useState(VISIBLE_EVENT_WINDOW)
  const { events: visibleEvents, hiddenCount } = useMemo(
    () => windowEvents(events, visibleCount),
    [events, visibleCount],
  )
  const items = useMemo(() => foldEvents(visibleEvents, live), [visibleEvents, live])
  // 线程里有没有「对话」（user/assistant/ask）——自动触发的生产只写工作过程
  // 事件，此时仍显示引导语，告诉教师可以吩咐 Agent（停止/继续/重试）。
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
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_HEIGHT_PX)}px`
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
      // 服务端两条车道（对话回复 / 制作）都没有在途任务时不动作——按键不能静默。
      const stopped = await stop()
      if (!stopped) setActionError('当前没有在跑的任务，无需停止')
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
      case 'plan-board':
        return (
          <PlanList
            key={`board-${item.eventId}`}
            title={item.plan.title}
            items={item.plan.items}
            variant="board"
          />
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
              onClick={() => setVisibleCount((prev) => prev + EXPAND_EVENT_STEP)}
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
        <div className={`composer ${styles.composerBox}`}>
          <textarea
            ref={textareaRef}
            value={text}
            maxLength={agentLimits.userText}
            rows={1}
            className={styles.composerInput}
            placeholder={
              touchInput
                ? '与 Agent 对话…（Enter 换行，点右侧按钮发送）'
                : '与 Agent 对话：给目标与目录、改方案、问进度…（Enter 发送，Shift+Enter 换行）'
            }
            onChange={(event) => {
              setText(event.target.value)
              autoGrow()
            }}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                !touchInput &&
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
                title={stopLabel}
                aria-label={stopLabel}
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
