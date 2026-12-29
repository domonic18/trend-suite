import { studentCitation, studentNearestTopic, studentQaContext, studentQaUsage } from '@trend-suite/contracts'
import type {
  StudentCitation,
  StudentNearestTopic,
  StudentQaContext,
  StudentQaUsage,
} from '@trend-suite/contracts'
import { CHAT_MESSAGES_PER_COURSE, CHAT_RECENT_LIMIT } from '../shared/model.js'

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

export interface RecentQuestion {
  courseId: string
  courseTitle: string
  questionId: string
  title: string
  at: number
}

/** 只依赖 localStorage 的最小读写面，便于测试注入内存实现。 */
export interface ChatStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const CHAT_KEY_PREFIX = 'trend-coach.chat.v1.course.'
export const CHAT_RECENT_KEY = 'trend-coach.chat.v1.recent'

export function chatCourseKey(courseId: string): string {
  return `${CHAT_KEY_PREFIX}${courseId}`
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
      const probe = 'trend-coach.chat.v1.probe'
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

/** 每课只保留最近 N 条消息，丢弃最旧的。 */
export function trimCourseMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  if (messages.length <= CHAT_MESSAGES_PER_COURSE) return [...messages]
  return messages.slice(messages.length - CHAT_MESSAGES_PER_COURSE)
}

export function loadCourseMessages(
  courseId: string,
  storage: ChatStorage = defaultChatStorage(),
): ChatMessage[] {
  let raw: string | null
  try {
    raw = storage.getItem(chatCourseKey(courseId))
  } catch {
    return []
  }
  if (raw === null) return []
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
  return trimCourseMessages(normalizeInterrupted(messages))
}

/** 写回本课消息；配额溢出时逐级裁剪到更早的历史，仍失败则静默放弃。 */
export function saveCourseMessages(
  courseId: string,
  messages: readonly ChatMessage[],
  storage: ChatStorage = defaultChatStorage(),
): void {
  const key = chatCourseKey(courseId)
  let candidate = trimCourseMessages(messages)
  for (;;) {
    try {
      storage.setItem(key, JSON.stringify(candidate))
      return
    } catch {
      if (candidate.length === 0) return
      candidate = candidate.slice(Math.ceil(candidate.length / 2))
      if (candidate.length === 0) {
        try {
          storage.setItem(key, '[]')
        } catch {
          /* 存储不可用：放弃持久化 */
        }
        return
      }
    }
  }
}

export function loadRecent(storage: ChatStorage = defaultChatStorage()): RecentQuestion[] {
  let raw: string | null
  try {
    raw = storage.getItem(CHAT_RECENT_KEY)
  } catch {
    return []
  }
  if (raw === null) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const entries: RecentQuestion[] = []
  for (const item of parsed) {
    const entry = sanitizeRecent(item)
    if (entry !== null) entries.push(entry)
  }
  return entries.slice(0, CHAT_RECENT_LIMIT)
}

export function upsertRecent(recent: readonly RecentQuestion[], entry: RecentQuestion): RecentQuestion[] {
  const rest = recent.filter(
    (item) => !(item.courseId === entry.courseId && item.questionId === entry.questionId),
  )
  return [entry, ...rest].slice(0, CHAT_RECENT_LIMIT)
}

export function saveRecent(
  entries: readonly RecentQuestion[],
  storage: ChatStorage = defaultChatStorage(),
): void {
  const candidate = entries.slice(0, CHAT_RECENT_LIMIT)
  try {
    storage.setItem(CHAT_RECENT_KEY, JSON.stringify(candidate))
  } catch {
    /* 配额溢出或不可用：最近提问是辅助信息，放弃本次写入 */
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
    createdAt: typeof value.createdAt === 'number' && Number.isFinite(value.createdAt) ? value.createdAt : 0,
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

function sanitizeRecent(value: unknown): RecentQuestion | null {
  if (!isObject(value)) return null
  const { courseId, courseTitle, questionId, title, at } = value
  if (typeof courseId !== 'string' || courseId === '') return null
  if (typeof questionId !== 'string' || questionId === '') return null
  if (typeof title !== 'string' || title === '') return null
  if (typeof at !== 'number' || !Number.isFinite(at)) return null
  return {
    courseId,
    courseTitle: typeof courseTitle === 'string' ? courseTitle : '',
    questionId,
    title,
    at,
  }
}

function isStatus(value: unknown): value is ChatMessageStatus {
  return value === 'done' || value === 'streaming' || value === 'stopped' || value === 'failed'
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
