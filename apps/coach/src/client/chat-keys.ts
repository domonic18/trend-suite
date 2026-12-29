import { PANEL_ASK_IDEMPOTENCY_PREFIX } from '../shared/model.js'

/** 面板内提问的幂等键：同一 questionId 的重试复用同一个键，云端命中不重复扣费。 */
export function panelAskIdempotencyKey(questionId: string): string {
  return `${PANEL_ASK_IDEMPOTENCY_PREFIX}${questionId}`
}

/** 生成对话消息 / 提问的本地标识；无 crypto.randomUUID 的环境回落时间戳 + 随机串。 */
export function newChatId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const time = Date.now().toString(36)
  const random = Math.random().toString(36).slice(2, 10)
  return `chat-${time}-${random}`
}

const RECENT_TITLE_MAX = 24

/** 最近提问列表的标题：折叠空白后截断，超长补省略号。 */
export function recentTitle(question: string): string {
  const flat = question.replace(/\s+/g, ' ').trim()
  const chars = Array.from(flat)
  if (chars.length <= RECENT_TITLE_MAX) return flat
  return `${chars.slice(0, RECENT_TITLE_MAX).join('')}…`
}
