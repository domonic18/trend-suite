import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { StudentQaContext } from '@trend-suite/contracts'
import { ApiError } from '../../lib/api.js'
import { isAuthError } from '../../lib/errors.js'
import type { Translate } from '../../lib/errors.js'
import { PlusIcon } from '../../lib/icons.js'
import { useBillingSummary } from '../billing/useBillingSummary.js'
import { ChatComposer } from './ChatComposer.js'
import { ChatEmpty } from './ChatEmpty.js'
import { ChatMessageView } from './ChatMessage.js'
import {
  consumePrefill,
  getChatStoreSnapshot,
  loadCourseChat,
  newSession,
  sendQuestion,
  subscribeChatStore,
} from './chat-store.js'
import { currentMessagesOf, emptyCourseChat, type ChatMessage, type CourseChat } from './chat-storage.js'
import { SessionMenu } from './SessionMenu.js'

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

/**
 * 课程面板右列的伴学对话面板：对话输出流 + 输入框，提问在原地完成、不切页。
 * 这里只做消息订阅、滚动跟随与发送接线；会话列表、消息、空态与输入区各自是独立组件。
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
  // 额度是辅助信息：进课读一次，回答完成 / 额度耗尽时重读；失败静默隐藏。
  const billing = useBillingSummary(courseId !== null, [courseId, doneCount, quotaFailed])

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

  const startNew = (): void => {
    if (courseId === null) return
    newSession(courseId)
    stickRef.current = true
    requestAnimationFrame(focusInput)
  }

  const fillExample = (text: string): void => {
    setInput(text)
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
        {courseId === null || messages.length === 0 ? (
          <ChatEmpty t={t} hasCourse={courseId !== null} onExample={fillExample} />
        ) : (
          messages.map((message) => (
            <ChatMessageView key={message.id} message={message} courseId={courseId} billing={billing} t={t} />
          ))
        )}
      </div>

      <ChatComposer
        t={t}
        courseId={courseId}
        streaming={streaming}
        input={input}
        billing={billing}
        inputRef={inputRef}
        onInput={setInput}
        onSubmit={submit}
      />
    </aside>
  )
}
