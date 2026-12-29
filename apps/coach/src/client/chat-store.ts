import type { StudentAskRequest, StudentAskStreamEvent, StudentQaContext } from '@trend-suite/contracts'
import { ApiError } from './api.js'
import { newChatId, panelAskIdempotencyKey, recentTitle } from './chat-keys.js'
import {
  loadCourseMessages,
  loadRecent,
  saveCourseMessages,
  saveRecent,
  trimCourseMessages,
  upsertRecent,
  type ChatMessage,
  type RecentQuestion,
} from './chat-storage.js'
import { streamAskEvents } from './chat-stream.js'

export interface ChatPrefill {
  seq: number
  text: string
}

export interface ChatStoreSnapshot {
  byCourse: Record<string, ChatMessage[]>
  recent: RecentQuestion[]
  prefill: ChatPrefill | null
  /** 每次 setPrefill 递增；输入框据此重新聚焦。 */
  focusQuestion: number
}

export interface AskOptions {
  context?: StudentQaContext
  courseTitle?: string
}

const EMPTY_MESSAGES: ChatMessage[] = []

let snapshot: ChatStoreSnapshot = {
  byCourse: {},
  recent: loadRecent(),
  prefill: null,
  focusQuestion: 0,
}
const listeners = new Set<() => void>()
/** 每课至多一个进行中的流。 */
const controllers = new Map<string, AbortController>()
let prefillSeq = 0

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

export function getCourseChat(courseId: string): ChatMessage[] {
  return snapshot.byCourse[courseId] ?? EMPTY_MESSAGES
}

function ensureCourseLoaded(courseId: string): ChatMessage[] {
  const existing = snapshot.byCourse[courseId]
  if (existing !== undefined) return existing
  const loaded = loadCourseMessages(courseId)
  snapshot = { ...snapshot, byCourse: { ...snapshot.byCourse, [courseId]: loaded } }
  return loaded
}

/** 首次进入某课对话时从本机存储懒加载（读出时异常中断的 streaming 已修正为 stopped）。 */
export function loadCourseChat(courseId: string): ChatMessage[] {
  const before = snapshot.byCourse[courseId]
  const loaded = ensureCourseLoaded(courseId)
  if (before === undefined) emit()
  return loaded
}

function commitCourse(courseId: string, messages: ChatMessage[]): void {
  snapshot = { ...snapshot, byCourse: { ...snapshot.byCourse, [courseId]: messages } }
  emit()
}

function persistCourse(courseId: string): void {
  const messages = snapshot.byCourse[courseId]
  if (messages !== undefined) saveCourseMessages(courseId, messages)
}

function setAssistant(
  courseId: string,
  assistantId: string,
  updater: (message: ChatMessage) => ChatMessage,
): void {
  const messages = snapshot.byCourse[courseId] ?? EMPTY_MESSAGES
  let changed = false
  const next = messages.map((message) => {
    if (message.id !== assistantId) return message
    changed = true
    return updater(message)
  })
  if (!changed) return
  commitCourse(courseId, next)
}

function markStopped(courseId: string, assistantId: string): void {
  const message = (snapshot.byCourse[courseId] ?? EMPTY_MESSAGES).find((item) => item.id === assistantId)
  if (message === undefined || message.status !== 'streaming') return
  setAssistant(courseId, assistantId, (item) => ({ ...item, status: 'stopped' }))
  persistCourse(courseId)
}

function courseTitleFor(courseId: string, provided: string | undefined): string {
  const trimmed = provided?.trim() ?? ''
  if (trimmed !== '') return trimmed
  return snapshot.recent.find((item) => item.courseId === courseId)?.courseTitle ?? ''
}

function recordRecent(entry: RecentQuestion): void {
  const next = upsertRecent(snapshot.recent, entry)
  snapshot = { ...snapshot, recent: next }
  saveRecent(next)
  emit()
}

function applyEvent(courseId: string, assistantId: string, event: StudentAskStreamEvent): void {
  if (event.type === 'citations') {
    setAssistant(courseId, assistantId, (message) => ({ ...message, citations: event.citations }))
    persistCourse(courseId)
    return
  }
  if (event.type === 'delta') {
    setAssistant(courseId, assistantId, (message) => ({ ...message, text: message.text + event.text }))
    return
  }
  if (event.type === 'error') {
    setAssistant(courseId, assistantId, (message) => ({
      ...message,
      status: 'failed',
      errorCode: event.code,
      errorMessage: event.message,
    }))
    persistCourse(courseId)
    return
  }
  const response = event.response
  setAssistant(courseId, assistantId, (message) => ({
    ...message,
    text: message.text === '' ? response.answer : message.text,
    status: 'done',
    outcome: response.outcome,
    citations: response.citations,
    nearest: response.nearest,
    usage: response.usage,
  }))
  persistCourse(courseId)
}

interface RunStreamInput {
  courseId: string
  assistantId: string
  questionId: string
  question: string
  context?: StudentQaContext | undefined
  courseTitle?: string | undefined
}

async function runStream(input: RunStreamInput): Promise<void> {
  const { courseId, assistantId, questionId, question, context } = input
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
      onEvent: (event) => {
        applyEvent(courseId, assistantId, event)
        if (event.type === 'done') {
          recordRecent({
            courseId,
            courseTitle: courseTitleFor(courseId, input.courseTitle),
            questionId,
            title: recentTitle(question),
            at: Date.now(),
          })
        }
      },
    })
  } catch (error) {
    if (error instanceof ApiError && error.code === 'aborted') {
      markStopped(courseId, assistantId)
    } else {
      const code = error instanceof ApiError ? error.code : 'network_error'
      const message = error instanceof ApiError ? error.message : ''
      setAssistant(courseId, assistantId, (item) => ({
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

/** 发起面板内提问：先落用户消息与流式助手占位，再走 SSE；每课仅允许一个进行中。 */
export function sendQuestion(courseId: string, question: string, options: AskOptions = {}): string | null {
  const text = question.trim()
  if (text === '' || controllers.has(courseId)) return null
  const existing = ensureCourseLoaded(courseId)
  const questionId = newChatId()
  const now = Date.now()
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
  commitCourse(courseId, trimCourseMessages([...existing, userMessage, assistantMessage]))
  persistCourse(courseId)
  void runStream({
    courseId,
    assistantId: assistantMessage.id,
    questionId,
    question: text,
    context,
    courseTitle: options.courseTitle,
  })
  return questionId
}

/** 用原 questionId 的幂等键与原上下文重发（云端幂等命中不重复扣费）。 */
export function retryAnswer(courseId: string, questionId: string, options: AskOptions = {}): string | null {
  if (controllers.has(courseId)) return null
  const messages = snapshot.byCourse[courseId] ?? EMPTY_MESSAGES
  const assistant = messages.find((message) => message.role === 'assistant' && message.questionId === questionId)
  const user = messages.find((message) => message.role === 'user' && message.questionId === questionId)
  if (assistant === undefined || user === undefined || user.text.trim() === '') return null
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
  commitCourse(
    courseId,
    messages.map((message) => (message.id === assistant.id ? reset : message)),
  )
  persistCourse(courseId)
  void runStream({
    courseId,
    assistantId: assistant.id,
    questionId,
    question: user.text.trim(),
    context,
    courseTitle: options.courseTitle,
  })
  return questionId
}

/** 停止本课进行中的流：保留已流式文本，状态标为 stopped 并落盘。 */
export function stopStreaming(courseId: string): void {
  controllers.get(courseId)?.abort()
  const messages = snapshot.byCourse[courseId] ?? EMPTY_MESSAGES
  let changed = false
  const next = messages.map((message) => {
    if (message.role !== 'assistant' || message.status !== 'streaming') return message
    changed = true
    return { ...message, status: 'stopped' as const }
  })
  if (!changed) return
  commitCourse(courseId, next)
  persistCourse(courseId)
}

/** 切节/切课/登出/卸载：中止全部进行中的流并落盘为 stopped。 */
export function abortChatStreams(): void {
  for (const controller of controllers.values()) controller.abort()
  for (const [courseId, messages] of Object.entries(snapshot.byCourse)) {
    if (!messages.some((message) => message.role === 'assistant' && message.status === 'streaming')) continue
    commitCourse(
      courseId,
      messages.map((message) =>
        message.role === 'assistant' && message.status === 'streaming'
          ? { ...message, status: 'stopped' as const }
          : message,
      ),
    )
    persistCourse(courseId)
  }
}

export function setPrefill(text: string): void {
  prefillSeq += 1
  snapshot = {
    ...snapshot,
    prefill: { seq: prefillSeq, text },
    focusQuestion: snapshot.focusQuestion + 1,
  }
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

/** 登出 / 测试：中止进行中的流并清空内存缓存，最近提问从本机存储重读。 */
export function resetChatStore(): void {
  for (const controller of controllers.values()) controller.abort()
  controllers.clear()
  snapshot = { byCourse: {}, recent: loadRecent(), prefill: null, focusQuestion: 0 }
  emit()
}
