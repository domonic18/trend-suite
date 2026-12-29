import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { StudentBillingSummaryResponse, StudentQaContext } from '@trend-suite/contracts'
import { ApiError, apiRequest } from './api.js'
import type { ChatMessage } from './chat-storage.js'
import {
  consumePrefill,
  getChatStoreSnapshot,
  loadCourseChat,
  retryAnswer,
  sendQuestion,
  stopStreaming,
  subscribeChatStore,
} from './chat-store.js'
import { Prose } from './DslBody.js'
import { errorText, isAuthError } from './errors.js'
import type { Translate } from './errors.js'
import { CitationChips, NearestTopics, UsageNote } from './fences.js'
import { AlertIcon, InfoIcon, SendIcon } from './icons.js'

export interface ChatFocusRequest {
  courseId: string
  questionId: string
  seq: number
}

export interface ChatPanelProps {
  t: Translate
  courseId: string | null
  courseTitle: string
  sectionTitle: string | null
  /** 发送时取当前课程/节/位置与选中文本；没有打开任何节时返回 null。 */
  buildContext: () => StudentQaContext | null
  /** 发送成功后通知调用方清掉「选中即问」的选中文本。 */
  onQuestionSent: () => void
  onAuthFailure: (error: unknown) => void
  onRequestClose: () => void
  /** 最近提问点开后定位到该问题的最新回答。 */
  focusRequest: ChatFocusRequest | null
}

const EMPTY_MESSAGES: ChatMessage[] = []
const INPUT_MAX = 2000
const FOCUS_FLASH_MS = 1800

interface BillingInfo {
  balance: number
  rechargeUrl: string | null
}

/** 课程面板右列的伴学对话面板：对话输出流 + 输入框，提问在原地完成、不切页。 */
export function ChatPanel({
  t,
  courseId,
  courseTitle,
  sectionTitle,
  buildContext,
  onQuestionSent,
  onAuthFailure,
  onRequestClose,
  focusRequest,
}: ChatPanelProps): React.ReactElement {
  const store = useSyncExternalStore(
    subscribeChatStore,
    getChatStoreSnapshot,
    getChatStoreSnapshot,
  )
  const messages = courseId === null ? EMPTY_MESSAGES : (store.byCourse[courseId] ?? EMPTY_MESSAGES)
  const [input, setInput] = useState('')
  const [billing, setBilling] = useState<BillingInfo | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const stickRef = useRef(true)
  const focusDoneRef = useRef(0)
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
    stickRef.current = true
  }, [courseId])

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
    const request = focusRequest
    if (request === null || courseId === null || request.courseId !== courseId) return
    if (focusDoneRef.current === request.seq) return
    const list = listRef.current
    if (list === null) return
    const target = Array.from(list.querySelectorAll<HTMLElement>('[data-role="assistant"]')).find(
      (element) => element.getAttribute('data-question-id') === request.questionId,
    )
    if (target === undefined) return
    focusDoneRef.current = request.seq
    target.scrollIntoView({ block: 'center', behavior: 'smooth' })
    target.classList.add('tc-chatFocus')
    window.setTimeout(() => target.classList.remove('tc-chatFocus'), FOCUS_FLASH_MS)
  }, [focusRequest, courseId, messages])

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
    const questionId = sendQuestion(courseId, text, {
      courseTitle,
      ...(context === null ? {} : { context }),
    })
    if (questionId === null) return
    setInput('')
    stickRef.current = true
    onQuestionSent()
  }, [courseId, streaming, input, buildContext, courseTitle, onQuestionSent])

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    submit()
  }

  return (
    <aside className="tc-courseChat" aria-label={t('chat.title')}>
      <header className="tc-chatHead">
        <span className="tc-chatAva" aria-hidden="true">
          势
        </span>
        <div className="tc-chatTitle">
          <b>{t('chat.title')}</b>
          <small>{t('chat.subtitle')}</small>
        </div>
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
            <ChatMessageView
              key={message.id}
              message={message}
              courseId={courseId}
              courseTitle={courseTitle}
              billing={billing}
              t={t}
            />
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

function ChatMessageView({
  message,
  courseId,
  courseTitle,
  billing,
  t,
}: {
  message: ChatMessage
  courseId: string
  courseTitle: string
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
    retryAnswer(courseId, questionId, { courseTitle })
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
