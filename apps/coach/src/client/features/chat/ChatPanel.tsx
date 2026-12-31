import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { StudentBillingSummaryResponse, StudentQaContext } from '@trend-suite/contracts'
import { ApiError, apiRequest } from '../../lib/api.js'
import { SESSION_TITLE_MAX } from './chat-keys.js'
import {
  consumePrefill,
  deleteSession,
  getChatStoreSnapshot,
  loadCourseChat,
  newSession,
  renameSession,
  retryAnswer,
  sendQuestion,
  stopStreaming,
  subscribeChatStore,
  switchSession,
} from './chat-store.js'
import {
  currentMessagesOf,
  emptyCourseChat,
  type ChatMessage,
  type ChatSession,
  type CourseChat,
} from './chat-storage.js'
import { Prose } from '../reader/DslBody.js'
import { errorText, isAuthError } from '../../lib/errors.js'
import type { Translate } from '../../lib/errors.js'
import { CitationChips, NearestTopics, UsageNote } from './fences.js'
import { groupSessions, historyTimeLabel, type SessionGroupKey } from './history.js'
import {
  AlertIcon,
  ChevronDownIcon,
  InfoIcon,
  PencilIcon,
  PlusIcon,
  SendIcon,
  TrashIcon,
} from '../../lib/icons.js'

export interface ChatPanelProps {
  t: Translate
  courseId: string | null
  sectionTitle: string | null
  /** 发送时取当前课程/节/位置与选中文本；没有打开任何节时返回 null。 */
  buildContext: () => StudentQaContext | null
  /** 发送成功后通知调用方清掉「选中即问」的选中文本。 */
  onQuestionSent: () => void
  onAuthFailure: (error: unknown) => void
  onRequestClose: () => void
  /** 桌面端一键收起：面板保持挂载（输入草稿与消息不丢），只整列隐藏。 */
  collapsed: boolean
}

const EMPTY_CHAT: CourseChat = emptyCourseChat()
const EMPTY_MESSAGES: ChatMessage[] = []
const INPUT_MAX = 2000
const JUST_NOW_MS = 60_000

interface BillingInfo {
  balance: number
  rechargeUrl: string | null
}

function sessionLabel(session: ChatSession, t: Translate): string {
  return session.title === '' ? t('chat.untitled') : session.title
}

/** 会话行的时间：一分钟内「刚刚」，今天显示时刻，昨天显示「昨天」，更早显示 N 天前或月-日。 */
function sessionStamp(updatedAt: number, now: number, t: Translate): string {
  if (updatedAt > now - JUST_NOW_MS) return t('chat.justNow')
  const label = historyTimeLabel(updatedAt, now)
  if (label.kind === 'clock' || label.kind === 'date') return label.text
  if (label.kind === 'yesterday') return t('chat.groupYesterday')
  if (label.kind === 'daysAgo') return t('chat.daysAgo', { days: label.days })
  return ''
}

/**
 * 课程面板右列的伴学对话面板：对话输出流 + 输入框，提问在原地完成、不切页。
 * 头部是会话切换器：当前会话标题点开本机会话列表（新对话 / 重命名 / 删除），旁边是「新对话」。
 */
export function ChatPanel({
  t,
  courseId,
  sectionTitle,
  buildContext,
  onQuestionSent,
  onAuthFailure,
  onRequestClose,
  collapsed,
}: ChatPanelProps): React.ReactElement {
  const store = useSyncExternalStore(
    subscribeChatStore,
    getChatStoreSnapshot,
    getChatStoreSnapshot,
  )
  const chat = courseId === null ? EMPTY_CHAT : (store.byCourse[courseId] ?? EMPTY_CHAT)
  const messages = courseId === null ? EMPTY_MESSAGES : currentMessagesOf(chat)
  const currentSessionId = chat.currentId
  const [input, setInput] = useState('')
  const [billing, setBilling] = useState<BillingInfo | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const stickRef = useRef(true)
  const authReportedRef = useRef(new Set<string>())

  const focusInput = useCallback((): void => {
    const element = inputRef.current
    if (element === null) return
    element.focus()
    const end = element.value.length
    element.setSelectionRange(end, end)
  }, [])

  useEffect(() => {
    if (courseId === null) return
    loadCourseChat(courseId)
  }, [courseId])

  // 进入课程或切换会话：回到这段会话的消息底部。
  useEffect(() => {
    stickRef.current = true
    const element = listRef.current
    if (element !== null) element.scrollTop = element.scrollHeight
  }, [courseId, currentSessionId])

  const prefill = store.prefill
  const prefillSeq = prefill?.seq ?? 0
  useEffect(() => {
    if (prefill === null || courseId === null) return
    if (prefill.seq !== prefillSeq) return
    setInput(prefill.text)
    consumePrefill(prefill.seq)
    requestAnimationFrame(focusInput)
  }, [prefillSeq, prefill, courseId, focusInput])

  const streaming = messages.some(
    (message) => message.role === 'assistant' && message.status === 'streaming',
  )

  useEffect(() => {
    const element = listRef.current
    if (element === null || !stickRef.current) return
    element.scrollTop = element.scrollHeight
  }, [messages])

  useEffect(() => {
    for (const message of messages) {
      if (message.role !== 'assistant' || message.status !== 'failed') continue
      if (message.errorCode === undefined || authReportedRef.current.has(message.id)) continue
      const error = new ApiError(message.errorCode, 0, message.errorMessage ?? '')
      if (!isAuthError(error)) continue
      authReportedRef.current.add(message.id)
      onAuthFailure(error)
    }
  }, [messages, onAuthFailure])

  const doneCount = useMemo(
    () => messages.filter((message) => message.role === 'assistant' && message.status === 'done').length,
    [messages],
  )
  const quotaFailed = useMemo(
    () =>
      messages.some(
        (message) =>
          message.role === 'assistant' &&
          message.status === 'failed' &&
          message.errorCode === 'quota_exhausted',
      ),
    [messages],
  )
  useEffect(() => {
    if (courseId === null) return
    let cancelled = false
    apiRequest<StudentBillingSummaryResponse>('/billing/summary')
      .then((response) => {
        if (cancelled) return
        setBilling({ balance: response.balance, rechargeUrl: response.rechargeUrl })
      })
      .catch(() => {
        /* 额度条是辅助信息：读取失败静默隐藏，不影响问答 */
      })
    return () => {
      cancelled = true
    }
  }, [courseId, doneCount, quotaFailed])

  const onListScroll = (): void => {
    const element = listRef.current
    if (element === null) return
    stickRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48
  }

  const submit = useCallback((): void => {
    if (courseId === null || streaming) return
    const text = input.trim()
    if (text === '') return
    const context = buildContext()
    const questionId = sendQuestion(courseId, text, context === null ? {} : { context })
    if (questionId === null) return
    setInput('')
    stickRef.current = true
    onQuestionSent()
  }, [courseId, streaming, input, buildContext, onQuestionSent])

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    submit()
  }

  const startNew = (): void => {
    if (courseId === null) return
    newSession(courseId)
    stickRef.current = true
    requestAnimationFrame(focusInput)
  }

  return (
    <aside
      id="tc-course-chat"
      className={`tc-courseChat${collapsed ? ' tc-collapsed' : ''}`}
      aria-label={t('chat.title')}
      aria-hidden={collapsed ? 'true' : undefined}
    >
      <header className="tc-chatHead">
        <span className="tc-chatAva" aria-hidden="true">
          势
        </span>
        {courseId === null ? null : (
          <SessionMenu t={t} courseId={courseId} chat={chat} onNew={startNew} />
        )}
        <button
          type="button"
          className="tc-iconBtn tc-chatNewIcon"
          title={t('chat.newSession')}
          aria-label={t('chat.newSession')}
          disabled={courseId === null}
          onClick={startNew}
        >
          <PlusIcon size={14} />
        </button>
        {sectionTitle !== null ? (
          <span className="tc-chatScope" title={sectionTitle}>
            {t('chat.scopeBadge')}
          </span>
        ) : null}
        <button
          type="button"
          className="tc-iconBtn tc-chatClose"
          title={t('chat.close')}
          aria-label={t('chat.close')}
          onClick={onRequestClose}
        >
          ×
        </button>
      </header>

      <div className="tc-chatList" ref={listRef} onScroll={onListScroll}>
        {courseId === null ? (
          <div className="tc-chatEmpty">
            <div className="tc-chatEmptyMark" aria-hidden="true">
              势
            </div>
            <p>{t('chat.pickCourse')}</p>
          </div>
        ) : messages.length === 0 ? (
          <div className="tc-chatEmpty">
            <div className="tc-chatEmptyMark" aria-hidden="true">
              势
            </div>
            <b>{t('chat.emptyTitle')}</b>
            <p>{t('chat.emptyBody')}</p>
            <div className="tc-chatExamples">
              {[t('chat.example1'), t('chat.example2'), t('chat.example3')].map((example) => (
                <button
                  key={example}
                  type="button"
                  className="tc-chatExample"
                  onClick={() => {
                    setInput(example)
                    requestAnimationFrame(focusInput)
                  }}
                >
                  {example}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((message) => (
            <ChatMessageView key={message.id} message={message} courseId={courseId} billing={billing} t={t} />
          ))
        )}
      </div>

      <div className="tc-chatComposer">
        <div className="tc-chatInputWrap">
          <textarea
            ref={inputRef}
            className="tc-chatInput"
            value={input}
            rows={2}
            maxLength={INPUT_MAX}
            placeholder={t('chat.placeholder')}
            aria-label={t('chat.placeholder')}
            disabled={courseId === null}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={onInputKeyDown}
          />
          <div className="tc-chatBar">
            {billing !== null ? (
              billing.rechargeUrl !== null ? (
                <a
                  className="tc-chatQuota"
                  href={billing.rechargeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={t('chat.quotaTitle')}
                >
                  {t('chat.quota', { balance: billing.balance })}
                </a>
              ) : (
                <span className="tc-chatQuota">{t('chat.quota', { balance: billing.balance })}</span>
              )
            ) : null}
            {streaming && courseId !== null ? (
              <button type="button" className="tc-chatStopBtn" onClick={() => stopStreaming(courseId)}>
                {t('chat.stop')}
              </button>
            ) : null}
            <button
              type="button"
              className="tc-chatSend"
              title={t('chat.send')}
              aria-label={t('chat.send')}
              disabled={courseId === null || streaming || input.trim() === ''}
              onClick={submit}
            >
              <SendIcon size={14} />
            </button>
          </div>
        </div>
        <div className="tc-chatHint">
          <span>{t('chat.inputHint')}</span>
          <span>{input.length > 0 ? t('chat.count', { count: input.length }) : t('chat.localNote')}</span>
        </div>
      </div>
    </aside>
  )
}

/**
 * 会话切换器：当前会话标题即触发器，点开本机会话列表（按今天 / 昨天 / 更早分组）；
 * 顶部「新对话」，行 hover 出重命名 / 删除（删除两步行内确认）；外点 / Esc 收起。
 */
function SessionMenu({
  t,
  courseId,
  chat,
  onNew,
}: {
  t: Translate
  courseId: string
  chat: CourseChat
  onNew: () => void
}): React.ReactElement {
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const menuId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    setOpen(false)
  }, [courseId])

  useEffect(() => {
    if (!open) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const current = chat.sessions.find((session) => session.id === chat.currentId)
  const title = current === undefined ? t('chat.newSession') : sessionLabel(current, t)
  const groups = useMemo(() => groupSessions(chat.sessions, now), [chat.sessions, now])
  const close = (): void => {
    setOpen(false)
    triggerRef.current?.focus()
  }

  return (
    <div className="tc-chatSessionWrap" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="tc-chatSessionCur"
        title={t('chat.sessionList')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="tc-chatSessionCurText">{title}</span>
        <ChevronDownIcon size={12} className="tc-chatSessionChev" />
      </button>
      {open ? (
        <div className="tc-chatHistoryPop" id={menuId} role="menu" aria-label={t('chat.sessionList')}>
          <button
            type="button"
            role="menuitem"
            className="tc-chatNew"
            onClick={() => {
              onNew()
              close()
            }}
          >
            <PlusIcon size={13} />
            {t('chat.newSession')}
          </button>
          <div className="tc-chatHistoryList">
            {groups.length === 0 ? (
              <div className="tc-chatHistoryEmpty">{t('chat.noSessions')}</div>
            ) : (
              groups.map((group) => (
                <React.Fragment key={group.key}>
                  <div className="tc-chatGrp">{groupLabel(group.key, t)}</div>
                  {group.sessions.map((session) => (
                    <SessionRow
                      key={session.id}
                      t={t}
                      courseId={courseId}
                      session={session}
                      current={session.id === chat.currentId}
                      now={now}
                      onPicked={close}
                    />
                  ))}
                </React.Fragment>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function groupLabel(key: SessionGroupKey, t: Translate): string {
  if (key === 'today') return t('chat.groupToday')
  if (key === 'yesterday') return t('chat.groupYesterday')
  return t('chat.groupEarlier')
}

type RowMode = 'idle' | 'rename' | 'confirm'

/** 会话行：点行切换；hover 出重命名 / 删除；重命名行内输入（Enter / 失焦提交，Esc 取消），删除两步确认。 */
function SessionRow({
  t,
  courseId,
  session,
  current,
  now,
  onPicked,
}: {
  t: Translate
  courseId: string
  session: ChatSession
  current: boolean
  now: number
  onPicked: () => void
}): React.ReactElement {
  const [mode, setMode] = useState<RowMode>('idle')
  const [draft, setDraft] = useState(session.title)
  const settledRef = useRef(false)
  const label = sessionLabel(session, t)
  const stamp = sessionStamp(session.updatedAt, now, t)

  const commitRename = (cancel: boolean): void => {
    if (settledRef.current) return
    settledRef.current = true
    if (!cancel) renameSession(courseId, session.id, draft)
    setMode('idle')
  }

  return (
    <div
      className={`tc-chatSessionRow${current ? ' tc-on' : ''}${mode === 'confirm' ? ' tc-confirm' : ''}`}
      data-session-id={session.id}
    >
      {mode === 'rename' ? (
        <input
          className="tc-chatRename"
          value={draft}
          maxLength={SESSION_TITLE_MAX}
          aria-label={t('chat.rename')}
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (settledRef.current) return
            settledRef.current = true
            renameSession(courseId, session.id, draft)
            setMode('idle')
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') {
              event.preventDefault()
              commitRename(false)
            } else if (event.key === 'Escape') {
              // Esc 只取消重命名、不关会话列表。
              event.preventDefault()
              event.stopPropagation()
              commitRename(true)
            }
          }}
        />
      ) : mode === 'confirm' ? (
        <>
          <span className="tc-chatConfirmText">
            <b>{t('chat.delete')}</b>
            {t('chat.deleteConfirm')}
          </span>
          <button
            type="button"
            className="tc-chatConfirmYes"
            onClick={() => deleteSession(courseId, session.id)}
          >
            {t('chat.delete')}
          </button>
          <button type="button" className="tc-chatConfirmNo" autoFocus onClick={() => setMode('idle')}>
            {t('chat.cancel')}
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            role="menuitem"
            className="tc-chatSessionPick"
            title={label}
            aria-current={current ? 'true' : undefined}
            onClick={() => {
              switchSession(courseId, session.id)
              onPicked()
            }}
          >
            <span className="tc-chatSessionTitle">{label}</span>
            {stamp === '' ? null : (
              <time className="tc-chatSessionTime" dateTime={new Date(session.updatedAt).toISOString()}>
                {stamp}
              </time>
            )}
          </button>
          <span className="tc-chatSessionActs">
            <button
              type="button"
              title={t('chat.rename')}
              aria-label={t('chat.rename')}
              onClick={() => {
                settledRef.current = false
                setDraft(session.title)
                setMode('rename')
              }}
            >
              <PencilIcon size={12} />
            </button>
            <button
              type="button"
              className="tc-chatSessionDel"
              title={t('chat.delete')}
              aria-label={t('chat.delete')}
              onClick={() => setMode('confirm')}
            >
              <TrashIcon size={12} />
            </button>
          </span>
        </>
      )}
    </div>
  )
}

function ChatMessageView({
  message,
  courseId,
  billing,
  t,
}: {
  message: ChatMessage
  courseId: string
  billing: BillingInfo | null
  t: Translate
}): React.ReactElement {
  const questionId = message.questionId
  const questionAttr = questionId === undefined ? {} : { 'data-question-id': questionId }
  if (message.role === 'user') {
    return (
      <div className="tc-chatMsg tc-chatUser" data-role="user" {...questionAttr}>
        <div className="tc-chatBubble">{message.text}</div>
      </div>
    )
  }

  const streaming = message.status === 'streaming'
  const quotaBlocked = message.status === 'failed' && message.errorCode === 'quota_exhausted'
  const errorMessage =
    message.status === 'failed' && !quotaBlocked
      ? errorText(new ApiError(message.errorCode ?? 'unknown', 0, message.errorMessage ?? ''), t)
      : ''
  const retry = (): void => {
    if (questionId === undefined) return
    retryAnswer(courseId, questionId)
  }

  return (
    <div
      className={`tc-chatMsg tc-chatAi${streaming ? ' tc-chatStreaming' : ''}`}
      data-role="assistant"
      {...questionAttr}
      {...(streaming ? { 'aria-busy': 'true' } : {})}
    >
      <div className="tc-chatWho">
        <span className="tc-chatAva" aria-hidden="true">
          势
        </span>
        <span>{t('chat.title')}</span>
      </div>
      {message.text !== '' ? (
        <div className="tc-prose tc-chatProse">
          <Prose text={message.text} headingIds={false} />
        </div>
      ) : null}
      {streaming && message.text === '' ? (
        <div className="tc-chatThinking">
          <span className="tc-chatCursor" aria-hidden="true" />
          {t('chat.thinking')}
        </div>
      ) : null}
      {streaming ? (
        <div className="tc-chatActions">
          <button type="button" className="tc-chatStopBtn" onClick={() => stopStreaming(courseId)}>
            {t('chat.stop')}
          </button>
        </div>
      ) : null}
      {message.status === 'stopped' ? (
        <div className="tc-chatActions">
          <span className="tc-chatStopped">{t('chat.stopped')}</span>
          {questionId !== undefined ? (
            <button type="button" className="tc-chatRetry" onClick={retry}>
              {t('chat.retry')}
            </button>
          ) : null}
        </div>
      ) : null}
      {message.status === 'failed' ? (
        quotaBlocked ? (
          <div className="tc-chatNotice tc-chatNoticeWarn" role="alert">
            <AlertIcon size={14} />
            <div className="tc-chatNoticeBody">
              <b>{t('chat.quotaTitle')}</b> {t('chat.quotaBody')}
              {billing !== null && billing.rechargeUrl !== null ? (
                <>
                  {' '}
                  <a href={billing.rechargeUrl} target="_blank" rel="noopener noreferrer">
                    {t('chat.recharge')} →
                  </a>
                </>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="tc-chatActions">
            <span className="tc-chatStopped tc-error">
              {t('chat.failed')}：{errorMessage}
            </span>
            {questionId !== undefined ? (
              <button type="button" className="tc-chatRetry" onClick={retry}>
                {t('chat.retry')}
              </button>
            ) : null}
          </div>
        )
      ) : null}
      {message.status === 'done' ? (
        <>
          {message.outcome === 'not_covered' ? (
            <div className="tc-chatNotice" role="status">
              <InfoIcon size={14} />
              <div className="tc-chatNoticeBody">{t('chat.notCovered')}</div>
            </div>
          ) : null}
          {message.citations !== undefined && message.citations.length > 0 ? (
            <CitationChips citations={message.citations} t={t} />
          ) : null}
          {message.outcome === 'not_covered' &&
          message.nearest !== undefined &&
          message.nearest.length > 0 ? (
            <NearestTopics topics={message.nearest} t={t} />
          ) : null}
          {message.usage !== undefined ? <UsageNote usage={message.usage} t={t} /> : null}
        </>
      ) : null}
    </div>
  )
}
