import { studentCitation, studentNearestTopic, studentQaContext, studentQaUsage } from '@trend-suite/contracts'
import type {
  StudentCitation,
  StudentNearestTopic,
  StudentQaContext,
  StudentQaUsage,
} from '@trend-suite/contracts'
import { newChatId, sessionTitle } from './chat-keys.js'

export type ChatRole = 'user' | 'assistant'
export type ChatMessageStatus = 'done' | 'streaming' | 'stopped' | 'failed'

export interface ChatMessage {
  id: string
  role: ChatRole
  text: string
  /** 同一逻辑提问（用户消息与助手回答共用）；重试据此复用幂等键。 */
  questionId?: string
  status: ChatMessageStatus
  errorCode?: string
  errorMessage?: string
  outcome?: 'answered' | 'not_covered'
  citations?: StudentCitation[]
  nearest?: StudentNearestTopic[]
  usage?: StudentQaUsage
  /** 发起提问时的结构化上下文；重试按原上下文重发。 */
  context?: StudentQaContext
  createdAt: number
}

/** 一段会话：只是本机的分组，模型上下文与额度口径不因分段改变。 */
export interface ChatSession {
  id: string
  /** 默认取首问；学员改名后为改名结果，空串表示还没有可当标题的提问。 */
  title: string
  renamed: boolean
  createdAt: number
  /** 最近一次提问或回答完成的时间；会话列表按它排序并分今天 / 昨天 / 更早。 */
  updatedAt: number
  messages: ChatMessage[]
}

/** 一门课的对话：会话按 updatedAt 倒序；currentId 为 null 表示停在尚未提问的新对话。 */
export interface CourseChat {
  sessions: ChatSession[]
  currentId: string | null
}

/** 每课至多 20 段会话，每段保留最近 60 条消息。 */
export const CHAT_SESSIONS_PER_COURSE = 20
export const CHAT_MESSAGES_PER_SESSION = 60

/** 只依赖 localStorage 的最小读写面，便于测试注入内存实现。 */
export interface ChatStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  /** 迁移完旧版记录后清掉旧键；内存实现可以没有。 */
  removeItem?(key: string): void
  /** 枚举全部键，供启动时清扫旧版记录；内存实现可以没有。 */
  key?(index: number): string | null
  readonly length?: number
}

const CHAT_KEY_PREFIX = 'trend-coach.chat.v2.course.'
const LEGACY_CHAT_KEY_PREFIX = 'trend-coach.chat.v1.course.'
const LEGACY_RECENT_KEY = 'trend-coach.chat.v1.recent'

export function chatCourseKey(courseId: string): string {
  return `${CHAT_KEY_PREFIX}${courseId}`
}

export function emptyCourseChat(): CourseChat {
  return { sessions: [], currentId: null }
}

/** 当前会话的消息；停在尚未提问的新对话时为空。 */
export function currentMessagesOf(chat: CourseChat): ChatMessage[] {
  return chat.sessions.find((session) => session.id === chat.currentId)?.messages ?? []
}

const memory = new Map<string, string>()
const memoryStorage: ChatStorage = {
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => {
    memory.set(key, value)
  },
}

/** localStorage 可用则用它；隐私模式等不可用场景静默退回进程内存。 */
export function defaultChatStorage(): ChatStorage {
  try {
    if (typeof localStorage !== 'undefined') {
      const probe = 'trend-coach.chat.v2.probe'
      localStorage.setItem(probe, '1')
      localStorage.removeItem(probe)
      return localStorage
    }
  } catch {
    /* 隐私模式：退回内存 */
  }
  return memoryStorage
}

/** 读出时把上次异常中断的流式消息修正为已停止。 */
export function normalizeInterrupted(messages: readonly ChatMessage[]): ChatMessage[] {
  return messages.map((message) =>
    message.status === 'streaming' ? { ...message, status: 'stopped' } : message,
  )
}

/** 每段会话只保留最近 N 条消息，丢弃最旧的。 */
export function trimSessionMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  if (messages.length <= CHAT_MESSAGES_PER_SESSION) return [...messages]
  return messages.slice(messages.length - CHAT_MESSAGES_PER_SESSION)
}

/** 落盘前的收敛：丢掉没有提问的空会话，每段裁到消息上限，超出会话上限时丢最旧的非当前会话；无需收敛时原样返回。 */
export function pruneCourseChat(chat: CourseChat): CourseChat {
  const kept = chat.sessions.filter(
    (session) => session.id === chat.currentId || session.messages.some((message) => message.role === 'user'),
  )
  const sessions = kept.map((session) =>
    session.messages.length > CHAT_MESSAGES_PER_SESSION
      ? { ...session, messages: trimSessionMessages(session.messages) }
      : session,
  )
  if (sessions.length > CHAT_SESSIONS_PER_COURSE) {
    const dropped = new Set<string>()
    for (let index = sessions.length - 1; index >= 0; index -= 1) {
      if (sessions.length - dropped.size <= CHAT_SESSIONS_PER_COURSE) break
      const session = sessions[index]
      if (session !== undefined && session.id !== chat.currentId) dropped.add(session.id)
    }
    return { sessions: sessions.filter((session) => !dropped.has(session.id)), currentId: chat.currentId }
  }
  const unchanged =
    sessions.length === chat.sessions.length && sessions.every((session, index) => session === chat.sessions[index])
  return unchanged ? chat : { sessions, currentId: chat.currentId }
}

/** 读出一门课的对话；没有 v2 记录时把旧版平铺消息迁移成一段会话。 */
export function loadCourseChat(
  courseId: string,
  storage: ChatStorage = defaultChatStorage(),
): CourseChat {
  let raw: string | null
  try {
    raw = storage.getItem(chatCourseKey(courseId))
  } catch {
    return emptyCourseChat()
  }
  if (raw === null) return migrateLegacyCourse(courseId, storage)
  return parseCourseChat(raw) ?? emptyCourseChat()
}

/** 写回一门课的对话；配额溢出时逐级让出更早的历史，仍失败则静默放弃。返回真正落盘的那份（可能已被裁剪）。 */
export function saveCourseChat(
  courseId: string,
  chat: CourseChat,
  storage: ChatStorage = defaultChatStorage(),
): CourseChat {
  const key = chatCourseKey(courseId)
  let candidate = pruneCourseChat(chat)
  for (;;) {
    try {
      storage.setItem(key, JSON.stringify(candidate))
      return candidate
    } catch {
      const shrunk = shrinkCourseChat(candidate)
      if (shrunk === null) return candidate
      candidate = shrunk
    }
  }
}

/** 启动时清扫旧版记录：删掉已无读者的「最近提问」，并把各课的平铺消息迁移成一段会话。 */
export function sweepLegacyChatStorage(storage: ChatStorage = defaultChatStorage()): void {
  try {
    storage.removeItem?.(LEGACY_RECENT_KEY)
  } catch {
    /* 存储不可用：旧键留在本机也无读者 */
  }
  if (storage.key === undefined || storage.length === undefined) return
  let count: number
  try {
    count = storage.length
  } catch {
    return
  }
  const legacyKeys: string[] = []
  for (let index = 0; index < count; index += 1) {
    try {
      const key = storage.key(index)
      if (key !== null && key.startsWith(LEGACY_CHAT_KEY_PREFIX)) legacyKeys.push(key)
    } catch {
      return
    }
  }
  for (const key of legacyKeys) {
    loadCourseChat(key.slice(LEGACY_CHAT_KEY_PREFIX.length), storage)
  }
}

/** 旧版（v1）是每课一条平铺消息：整段并成一段会话，标题取首问。 */
function migrateLegacyCourse(courseId: string, storage: ChatStorage): CourseChat {
  let raw: string | null
  try {
    raw = storage.getItem(`${LEGACY_CHAT_KEY_PREFIX}${courseId}`)
  } catch {
    return emptyCourseChat()
  }
  if (raw === null) return emptyCourseChat()
  const messages = parseMessageList(raw)
  if (messages.length === 0) {
    removeQuietly(storage, `${LEGACY_CHAT_KEY_PREFIX}${courseId}`)
    return emptyCourseChat()
  }
  const firstQuestion = messages.find((message) => message.role === 'user')
  const now = Date.now()
  const stamps = messages.map((message) => message.createdAt).filter((value) => value > 0)
  const session: ChatSession = {
    id: newChatId(),
    title: firstQuestion === undefined ? '' : sessionTitle(firstQuestion.text),
    renamed: false,
    createdAt: stamps[0] ?? now,
    updatedAt: stamps.at(-1) ?? now,
    messages,
  }
  const chat: CourseChat = { sessions: [session], currentId: session.id }
  saveCourseChat(courseId, chat, storage)
  removeQuietly(storage, `${LEGACY_CHAT_KEY_PREFIX}${courseId}`)
  return chat
}

function parseCourseChat(raw: string): CourseChat | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    return null
  }
  if (!isObject(parsed) || !Array.isArray(parsed.sessions)) return null
  const sessions: ChatSession[] = []
  for (const item of parsed.sessions) {
    const session = sanitizeSession(item)
    if (session !== null) sessions.push(session)
  }
  let currentId: string | null
  if (typeof parsed.currentId === 'string') {
    // 指向已不存在的会话（记录损坏或被裁掉）：回到最近的一段。
    currentId = sessions.some((session) => session.id === parsed.currentId)
      ? parsed.currentId
      : (sessions[0]?.id ?? null)
  } else if (parsed.currentId === null) {
    currentId = null
  } else {
    currentId = sessions[0]?.id ?? null
  }
  return { sessions, currentId }
}

function parseMessageList(raw: string): ChatMessage[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const messages: ChatMessage[] = []
  for (const item of parsed) {
    const message = sanitizeMessage(item)
    if (message !== null) messages.push(message)
  }
  return trimSessionMessages(normalizeInterrupted(messages))
}

/** 配额溢出时的下一档：先丢最旧的非当前会话，再把各段消息减半；已经无可让出时返回 null。 */
function shrinkCourseChat(chat: CourseChat): CourseChat | null {
  let index = -1
  for (let position = chat.sessions.length - 1; position >= 0; position -= 1) {
    const session = chat.sessions[position]
    if (session !== undefined && session.id !== chat.currentId) {
      index = position
      break
    }
  }
  if (index >= 0) {
    return { sessions: chat.sessions.filter((_session, position) => position !== index), currentId: chat.currentId }
  }
  if (!chat.sessions.some((session) => session.messages.length > 0)) return null
  return {
    sessions: chat.sessions.map((session) =>
      session.messages.length === 0
        ? session
        : { ...session, messages: session.messages.slice(Math.ceil(session.messages.length / 2)) },
    ),
    currentId: chat.currentId,
  }
}

function removeQuietly(storage: ChatStorage, key: string): void {
  try {
    storage.removeItem?.(key)
  } catch {
    /* 删不掉旧键不影响使用 */
  }
}

function sanitizeSession(value: unknown): ChatSession | null {
  if (!isObject(value) || typeof value.id !== 'string' || value.id === '') return null
  if (!Array.isArray(value.messages)) return null
  const messages: ChatMessage[] = []
  for (const item of value.messages) {
    const message = sanitizeMessage(item)
    if (message !== null) messages.push(message)
  }
  return {
    id: value.id,
    title: typeof value.title === 'string' ? value.title : '',
    renamed: value.renamed === true,
    createdAt: finiteOr(value.createdAt, 0),
    updatedAt: finiteOr(value.updatedAt, 0),
    messages: normalizeInterrupted(trimSessionMessages(messages)),
  }
}

function sanitizeMessage(value: unknown): ChatMessage | null {
  if (!isObject(value)) return null
  const { id, role, text, status } = value
  if (typeof id !== 'string' || id === '') return null
  if (role !== 'user' && role !== 'assistant') return null
  if (typeof text !== 'string') return null
  const message: ChatMessage = {
    id,
    role,
    text,
    status: isStatus(status) ? status : role === 'user' ? 'done' : 'stopped',
    createdAt: finiteOr(value.createdAt, 0),
  }
  if (typeof value.questionId === 'string' && value.questionId !== '') message.questionId = value.questionId
  if (typeof value.errorCode === 'string') message.errorCode = value.errorCode
  if (typeof value.errorMessage === 'string') message.errorMessage = value.errorMessage
  if (value.outcome === 'answered' || value.outcome === 'not_covered') message.outcome = value.outcome
  if (value.citations !== undefined) {
    const parsed = studentCitation.array().safeParse(value.citations)
    if (parsed.success) message.citations = parsed.data
  }
  if (value.nearest !== undefined) {
    const parsed = studentNearestTopic.array().safeParse(value.nearest)
    if (parsed.success) message.nearest = parsed.data
  }
  if (value.usage !== undefined) {
    const parsed = studentQaUsage.safeParse(value.usage)
    if (parsed.success) message.usage = parsed.data
  }
  if (value.context !== undefined) {
    const parsed = studentQaContext.safeParse(value.context)
    if (parsed.success) message.context = parsed.data
  }
  return message
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function isStatus(value: unknown): value is ChatMessageStatus {
  return value === 'done' || value === 'streaming' || value === 'stopped' || value === 'failed'
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
