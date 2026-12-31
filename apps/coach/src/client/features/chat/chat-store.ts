import type { StudentAskRequest, StudentAskStreamEvent, StudentQaContext } from '@trend-suite/contracts'
import { ApiError } from '../../lib/api.js'
import { cleanSessionTitle, newChatId, panelAskIdempotencyKey, sessionTitle } from './chat-keys.js'
import {
  currentMessagesOf,
  emptyCourseChat,
  loadCourseChat as readStoredCourseChat,
  saveCourseChat,
  sweepLegacyChatStorage,
  trimSessionMessages,
  type ChatMessage,
  type ChatSession,
  type CourseChat,
} from './chat-storage.js'
import { streamAskEvents } from './chat-stream.js'

export interface ChatPrefill {
  seq: number
  text: string
}

export interface ChatStoreSnapshot {
  byCourse: Record<string, CourseChat>
  prefill: ChatPrefill | null
}

export interface AskOptions {
  context?: StudentQaContext
}

const EMPTY_CHAT: CourseChat = emptyCourseChat()

let snapshot: ChatStoreSnapshot = { byCourse: {}, prefill: null }
const listeners = new Set<() => void>()
/** 每课至多一个进行中的流。 */
const controllers = new Map<string, AbortController>()
let prefillSeq = 0

// 装载时清扫一次旧版本机记录（删掉已无读者的「最近提问」、把各课平铺消息迁成会话）；失败不影响使用，读到旧记录时仍会就地迁移。
try {
  sweepLegacyChatStorage()
} catch {
  /* 存储不可用 */
}

// 刷新 / 关闭页面时在途的流式回答就地落盘为已停止：页面卸载后 fetch 的中止回调未必还跑得到，不能只靠它。
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', abortChatStreams)
}

function emit(): void {
  for (const listener of listeners) listener()
}

export function subscribeChatStore(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getChatStoreSnapshot(): ChatStoreSnapshot {
  return snapshot
}

/** 已进内存的课程对话；尚未加载的课返回空对话（读盘走 loadCourseChat）。 */
export function getCourseChat(courseId: string): CourseChat {
  return snapshot.byCourse[courseId] ?? EMPTY_CHAT
}

/** 当前会话的消息；停在尚未提问的新对话时为空。 */
export function currentMessages(courseId: string): ChatMessage[] {
  return currentMessagesOf(getCourseChat(courseId))
}

function ensureCourseLoaded(courseId: string): CourseChat {
  const existing = snapshot.byCourse[courseId]
  if (existing !== undefined) return existing
  const loaded = readStoredCourseChat(courseId)
  snapshot = { ...snapshot, byCourse: { ...snapshot.byCourse, [courseId]: loaded } }
  return loaded
}

/** 首次进入某课对话时从本机存储懒加载（旧版平铺记录在这里迁移成一段会话）。 */
export function loadCourseChat(courseId: string): CourseChat {
  const before = snapshot.byCourse[courseId]
  const loaded = ensureCourseLoaded(courseId)
  if (before === undefined) emit()
  return loaded
}

function commitCourse(courseId: string, chat: CourseChat): void {
  snapshot = { ...snapshot, byCourse: { ...snapshot.byCourse, [courseId]: chat } }
  emit()
}

/** 落盘；落盘时按上限 / 配额让出的会话同步从内存移除，列表里看到的与本机记录一致。 */
function persistCourse(courseId: string): void {
  const chat = snapshot.byCourse[courseId]
  if (chat === undefined) return
  const saved = saveCourseChat(courseId, chat)
  if (saved !== chat) commitCourse(courseId, saved)
}

/** 会话列表按更新时间倒序：有新提问或回答完成的会话挪到最前。 */
function bringToFront(sessions: readonly ChatSession[], session: ChatSession): ChatSession[] {
  return [session, ...sessions.filter((item) => item.id !== session.id)]
}

function setAssistant(
  courseId: string,
  sessionId: string,
  assistantId: string,
  updater: (message: ChatMessage) => ChatMessage,
): void {
  const chat = snapshot.byCourse[courseId]
  if (chat === undefined) return
  let changed = false
  const sessions = chat.sessions.map((session) => {
    if (session.id !== sessionId) return session
    let touched = false
    const messages = session.messages.map((message) => {
      if (message.id !== assistantId) return message
      touched = true
      return updater(message)
    })
    if (!touched) return session
    changed = true
    return { ...session, messages }
  })
  if (!changed) return
  commitCourse(courseId, { ...chat, sessions })
}

function findAssistant(courseId: string, sessionId: string, assistantId: string): ChatMessage | undefined {
  return snapshot.byCourse[courseId]?.sessions
    .find((session) => session.id === sessionId)
    ?.messages.find((message) => message.id === assistantId)
}

function markStopped(courseId: string, sessionId: string, assistantId: string): void {
  const message = findAssistant(courseId, sessionId, assistantId)
  if (message === undefined || message.status !== 'streaming') return
  setAssistant(courseId, sessionId, assistantId, (item) => ({ ...item, status: 'stopped' }))
  persistCourse(courseId)
}

/** 把进行中的流式回答落成已停止（保留已流式文本）并落盘。 */
function markStreamingStopped(courseId: string): void {
  const chat = snapshot.byCourse[courseId]
  if (chat === undefined) return
  let changed = false
  const sessions = chat.sessions.map((session) => {
    if (!session.messages.some((message) => message.role === 'assistant' && message.status === 'streaming')) {
      return session
    }
    changed = true
    return {
      ...session,
      messages: session.messages.map((message) =>
        message.role === 'assistant' && message.status === 'streaming'
          ? { ...message, status: 'stopped' as const }
          : message,
      ),
    }
  })
  if (!changed) return
  commitCourse(courseId, { ...chat, sessions })
  persistCourse(courseId)
}

function applyEvent(
  courseId: string,
  sessionId: string,
  assistantId: string,
  event: StudentAskStreamEvent,
): void {
  if (event.type === 'citations') {
    setAssistant(courseId, sessionId, assistantId, (message) => ({ ...message, citations: event.citations }))
    persistCourse(courseId)
    return
  }
  if (event.type === 'delta') {
    setAssistant(courseId, sessionId, assistantId, (message) => ({ ...message, text: message.text + event.text }))
    return
  }
  if (event.type === 'error') {
    setAssistant(courseId, sessionId, assistantId, (message) => ({
      ...message,
      status: 'failed',
      errorCode: event.code,
      errorMessage: event.message,
    }))
    persistCourse(courseId)
    return
  }
  const response = event.response
  setAssistant(courseId, sessionId, assistantId, (message) => ({
    ...message,
    text: message.text === '' ? response.answer : message.text,
    status: 'done',
    outcome: response.outcome,
    citations: response.citations,
    nearest: response.nearest,
    usage: response.usage,
  }))
  // 回答完成刷新会话的更新时间；流写回只认发起时捕获的会话，切走或新建会话不会串到别的会话。
  const chat = snapshot.byCourse[courseId]
  const session = chat?.sessions.find((item) => item.id === sessionId)
  if (chat !== undefined && session !== undefined) {
    commitCourse(courseId, {
      ...chat,
      sessions: chat.sessions.map((item) =>
        item.id === sessionId ? { ...item, updatedAt: Date.now() } : item,
      ),
    })
  }
  persistCourse(courseId)
}

interface RunStreamInput {
  courseId: string
  sessionId: string
  assistantId: string
  questionId: string
  question: string
  context?: StudentQaContext | undefined
}

async function runStream(input: RunStreamInput): Promise<void> {
  const { courseId, sessionId, assistantId, questionId, question, context } = input
  const controller = new AbortController()
  controllers.set(courseId, controller)
  const request: StudentAskRequest = {
    question,
    idempotencyKey: panelAskIdempotencyKey(questionId),
    ...(context === undefined ? {} : { context }),
  }
  try {
    await streamAskEvents(request, {
      signal: controller.signal,
      onEvent: (event) => applyEvent(courseId, sessionId, assistantId, event),
    })
  } catch (error) {
    if (error instanceof ApiError && error.code === 'aborted') {
      markStopped(courseId, sessionId, assistantId)
    } else {
      const code = error instanceof ApiError ? error.code : 'network_error'
      const message = error instanceof ApiError ? error.message : ''
      setAssistant(courseId, sessionId, assistantId, (item) => ({
        ...item,
        status: 'failed',
        errorCode: code,
        ...(message === '' ? {} : { errorMessage: message }),
      }))
      persistCourse(courseId)
    }
  } finally {
    if (controllers.get(courseId) === controller) controllers.delete(courseId)
  }
}

/**
 * 发起面板内提问：落在当前会话，停在尚未提问的新对话时新建一段并以首问定题；
 * 每课仅允许一个进行中的流。
 */
export function sendQuestion(courseId: string, question: string, options: AskOptions = {}): string | null {
  const text = question.trim()
  if (text === '' || controllers.has(courseId)) return null
  const chat = ensureCourseLoaded(courseId)
  const now = Date.now()
  const questionId = newChatId()
  const context = options.context
  const contextField = context === undefined ? {} : { context }
  const userMessage: ChatMessage = {
    id: newChatId(),
    role: 'user',
    text,
    questionId,
    status: 'done',
    ...contextField,
    createdAt: now,
  }
  const assistantMessage: ChatMessage = {
    id: newChatId(),
    role: 'assistant',
    text: '',
    questionId,
    status: 'streaming',
    ...contextField,
    createdAt: now,
  }
  const existing = chat.sessions.find((session) => session.id === chat.currentId)
  const base: ChatSession = existing ?? {
    id: newChatId(),
    title: sessionTitle(text),
    renamed: false,
    createdAt: now,
    updatedAt: now,
    messages: [],
  }
  const next: ChatSession = {
    ...base,
    updatedAt: now,
    messages: trimSessionMessages([...base.messages, userMessage, assistantMessage]),
  }
  commitCourse(courseId, { sessions: bringToFront(chat.sessions, next), currentId: next.id })
  persistCourse(courseId)
  void runStream({
    courseId,
    sessionId: next.id,
    assistantId: assistantMessage.id,
    questionId,
    question: text,
    context,
  })
  return questionId
}

/** 用原 questionId 的幂等键与原上下文重发（云端幂等命中不重复扣费）。 */
export function retryAnswer(courseId: string, questionId: string): string | null {
  if (controllers.has(courseId)) return null
  const chat = snapshot.byCourse[courseId]
  if (chat === undefined) return null
  for (const session of chat.sessions) {
    const assistant = session.messages.find(
      (message) => message.role === 'assistant' && message.questionId === questionId,
    )
    const user = session.messages.find((message) => message.role === 'user' && message.questionId === questionId)
    if (assistant === undefined || user === undefined || user.text.trim() === '') continue
    const context = assistant.context ?? user.context
    const reset: ChatMessage = {
      id: assistant.id,
      role: 'assistant',
      text: '',
      questionId,
      status: 'streaming',
      ...(context === undefined ? {} : { context }),
      createdAt: assistant.createdAt,
    }
    const next: ChatSession = {
      ...session,
      updatedAt: Date.now(),
      messages: session.messages.map((message) => (message.id === assistant.id ? reset : message)),
    }
    commitCourse(courseId, { ...chat, sessions: bringToFront(chat.sessions, next) })
    persistCourse(courseId)
    void runStream({
      courseId,
      sessionId: session.id,
      assistantId: assistant.id,
      questionId,
      question: user.text.trim(),
      context,
    })
    return questionId
  }
  return null
}

/** 停止本课进行中的流：保留已流式文本，状态标为 stopped 并落盘。 */
export function stopStreaming(courseId: string): void {
  controllers.get(courseId)?.abort()
  markStreamingStopped(courseId)
}

/** 中止并立刻让出「进行中」名额（新对话 / 切换 / 删除会话时用）；流里迟到的事件找不到目标会话，自然作废。 */
function abortStream(courseId: string): void {
  const controller = controllers.get(courseId)
  if (controller === undefined) return
  controllers.delete(courseId)
  controller.abort()
}

/** 另起一段新对话：在途的回答保留已流式文本并停止，输入区落在空的新对话上。 */
export function newSession(courseId: string): void {
  const chat = ensureCourseLoaded(courseId)
  if (chat.currentId === null && !controllers.has(courseId)) return
  abortStream(courseId)
  markStreamingStopped(courseId)
  const latest = snapshot.byCourse[courseId] ?? chat
  if (latest.currentId === null) return
  commitCourse(courseId, { sessions: latest.sessions, currentId: null })
  persistCourse(courseId)
}

/** 切到另一段会话；在途的回答先停下，当前会话的已流式文本保留。 */
export function switchSession(courseId: string, sessionId: string): void {
  const chat = ensureCourseLoaded(courseId)
  if (chat.currentId === sessionId || !chat.sessions.some((session) => session.id === sessionId)) return
  abortStream(courseId)
  markStreamingStopped(courseId)
  const latest = snapshot.byCourse[courseId] ?? chat
  commitCourse(courseId, { sessions: latest.sessions, currentId: sessionId })
  persistCourse(courseId)
}

/** 会话改名（空白或超限截断；改名后不再跟随首问）。 */
export function renameSession(courseId: string, sessionId: string, title: string): void {
  const cleaned = cleanSessionTitle(title)
  if (cleaned === '') return
  const chat = ensureCourseLoaded(courseId)
  if (!chat.sessions.some((session) => session.id === sessionId)) return
  commitCourse(courseId, {
    ...chat,
    sessions: chat.sessions.map((session) =>
      session.id === sessionId ? { ...session, title: cleaned, renamed: true } : session,
    ),
  })
  persistCourse(courseId)
}

/** 删除一段会话；删的是当前会话时切到最近的一段（没有了就停在空的新对话）。 */
export function deleteSession(courseId: string, sessionId: string): void {
  const chat = ensureCourseLoaded(courseId)
  if (!chat.sessions.some((session) => session.id === sessionId)) return
  abortStream(courseId)
  const sessions = chat.sessions.filter((session) => session.id !== sessionId)
  const currentId = chat.currentId === sessionId ? (sessions[0]?.id ?? null) : chat.currentId
  commitCourse(courseId, { sessions, currentId })
  persistCourse(courseId)
}

/** 切节/切课/登出/卸载：中止全部进行中的流并落盘为 stopped。 */
export function abortChatStreams(): void {
  for (const courseId of [...controllers.keys()]) abortStream(courseId)
  for (const courseId of Object.keys(snapshot.byCourse)) markStreamingStopped(courseId)
}

export function setPrefill(text: string): void {
  prefillSeq += 1
  snapshot = { ...snapshot, prefill: { seq: prefillSeq, text } }
  emit()
}

export function getPrefill(): ChatPrefill | null {
  return snapshot.prefill
}

export function consumePrefill(seq: number): void {
  if (snapshot.prefill?.seq !== seq) return
  snapshot = { ...snapshot, prefill: null }
  emit()
}

/** 登出 / 测试：中止进行中的流并清空内存缓存；顺带清扫旧版本机记录。 */
export function resetChatStore(): void {
  for (const courseId of [...controllers.keys()]) abortStream(courseId)
  controllers.clear()
  sweepLegacyChatStorage()
  snapshot = { byCourse: {}, prefill: null }
  emit()
}
