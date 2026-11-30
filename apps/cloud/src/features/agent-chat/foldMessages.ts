import type { AgentMessageView } from '@trend-suite/contracts'

/**
 * 渲染前折叠（arch/08 §6）：todo 由页首 TodoPanel 承载不进流；连续系统事件
 * 归组——单条直出，多条折叠成可展开组（含 err 的组默认展开，失败不静默）。
 *
 * 阶段分隔：一课一线程后方案期与制作期在同一条流里，批准那一下要有个可见的分界
 * （否则教师看到的是一长段连续对话，不知道制作从哪句话开始）。
 */
export type ChatItem =
  | { kind: 'message'; message: AgentMessageView }
  | { kind: 'events'; events: AgentMessageView[]; hasErr: boolean }
  | { kind: 'divider'; label: string; messageId: string }

export function foldChatItems(messages: AgentMessageView[]): ChatItem[] {
  const items: ChatItem[] = []
  let buffer: AgentMessageView[] = []
  const flush = () => {
    if (buffer.length === 0) return
    items.push({
      kind: 'events',
      events: buffer,
      hasErr: buffer.some((m) => m.role === 'event' && m.level === 'err'),
    })
    buffer = []
  }
  for (const message of messages) {
    if (message.role === 'todo') continue // TodoPanel 渲染最新一份；不打断事件组（todo 与 event 交错是常态）
    if (message.role === 'event' && message.kind === 'plan_approved') {
      flush()
      items.push({ kind: 'divider', label: '本轮制作开始', messageId: message.id })
      items.push({ kind: 'message', message })
      continue
    }
    if (message.role === 'event') {
      buffer.push(message)
      continue
    }
    flush()
    items.push({ kind: 'message', message })
  }
  flush()
  return items
}

/** 线程内最新一份 todo（TodoPanel 用）。 */
export function latestTodo(messages: AgentMessageView[]): AgentMessageView | null {
  let found: AgentMessageView | null = null
  for (const message of messages) {
    if (message.role === 'todo') found = message
  }
  return found
}
