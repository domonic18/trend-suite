import { AGENT_EVENT_KIND, type AgentMessageView } from '@trend-suite/contracts'

/**
 * 渲染前折叠（arch/08 §6）：todo 由页首 TodoPanel 承载不进流。
 *
 * 对话流回归纯对话（arch/05 §6 节级 Agent）：制作进度全部由右栏看板按节呈现，
 * 流里只保留对话消息（user/assistant/question/answer）、一般事件（相邻折叠成
 * 一组）与本轮制作的小结卡。旧九步 step_* 事件作为普通事件落组（只读历史）。
 */

export type ChatItem =
  | { kind: 'message'; message: AgentMessageView }
  | { kind: 'events'; events: AgentMessageView[]; hasErr: boolean }
  | { kind: 'divider'; label: string; messageId: string }
  | {
      kind: 'summaryCard'
      message: AgentMessageView
      completed: number | null
      total: number | null
      suspended: { sectionId: string; title: string | null }[]
    }

export function foldChatItems(messages: AgentMessageView[]): ChatItem[] {
  const out: ChatItem[] = []
  let plainBuffer: AgentMessageView[] = []
  // 小结卡的挂起节标题从全量事件里补（contract 只带 sectionId）。
  const titleBySection = new Map<string, string | null>()

  const flushPlain = () => {
    if (plainBuffer.length === 0) return
    out.push({
      kind: 'events',
      events: plainBuffer,
      hasErr: plainBuffer.some((m) => m.role === 'event' && m.level === 'err'),
    })
    plainBuffer = []
  }

  for (const message of messages) {
    if (message.role === 'todo') continue // TodoPanel 渲染最新一份；不打断事件组（todo 与 event 交错是常态）
    if (message.role === 'event') {
      if (typeof message.sectionId === 'string') {
        const known = titleBySection.get(message.sectionId)
        if (message.sectionTitle || known === undefined) {
          titleBySection.set(message.sectionId, message.sectionTitle ?? known ?? null)
        }
      }
      if (message.kind === AGENT_EVENT_KIND.planApproved) {
        flushPlain()
        out.push({ kind: 'divider', label: '本轮制作开始', messageId: message.id })
        out.push({ kind: 'message', message })
        continue
      }
      if (
        message.kind === AGENT_EVENT_KIND.productionCompleted &&
        typeof message.completed === 'number' &&
        typeof message.total === 'number'
      ) {
        flushPlain()
        const suspended = (message.suspendedSectionIds ?? []).map((sectionId) => ({
          sectionId,
          title: titleBySection.get(sectionId) ?? null,
        }))
        out.push({
          kind: 'summaryCard',
          message,
          completed: message.completed,
          total: message.total,
          suspended,
        })
        continue
      }
      plainBuffer.push(message)
      continue
    }
    // 对话消息：事件组边界。
    flushPlain()
    out.push({ kind: 'message', message })
  }
  flushPlain()
  return out
}

/** 线程内最新一份 todo（TodoPanel 用）。 */
export function latestTodo(messages: AgentMessageView[]): AgentMessageView | null {
  let found: AgentMessageView | null = null
  for (const message of messages) {
    if (message.role === 'todo') found = message
  }
  return found
}
