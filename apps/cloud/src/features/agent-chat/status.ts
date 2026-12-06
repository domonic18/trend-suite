import { AGENT_NOTE_KIND, type AgentEventView } from '@trend-suite/contracts'

/** 对话流状态徽章（arch/08 v9 §6）：五态字典，从事件流与活性推导。 */
export type ChatStatus = 'running' | 'waiting' | 'idle' | 'stopped' | 'failed'

export const STATUS_TEXT: Record<ChatStatus, string> = {
  running: '正在处理',
  waiting: '待确认',
  idle: '在线',
  stopped: '已停止',
  failed: '已中断',
}

export function chatStatusOf(input: {
  alive: boolean
  drafting: boolean
  pendingAskId: string | null
  events: AgentEventView[]
}): ChatStatus {
  // 终态只在它是「最后一条事件」时呈现——停止/失败后教师重新发起并得到
  // 回复，状态应回到在线，而不是被旧事件一直压住。
  const last = input.events[input.events.length - 1]
  if (last) {
    if (last.kind === 'run_ended') {
      if (last.outcome === 'stopped') return 'stopped'
      if (last.outcome === 'failed' || last.outcome === 'suspended' || last.outcome === 'interrupted') {
        return 'failed'
      }
    } else if (last.kind === 'note') {
      if (last.noteKind === AGENT_NOTE_KIND.runFailed) return 'failed'
      if (last.noteKind === AGENT_NOTE_KIND.chatStopped) return 'stopped'
    }
  }
  if (input.alive || input.drafting) return 'running'
  if (input.pendingAskId) return 'waiting'
  return 'idle'
}

/** 空闲心跳文案：agent 在途但暂无新事件时，让页面不是死的。 */
export function heartbeatText(draftingLabel: string | null): string {
  return draftingLabel ?? 'Agent 正在工作…'
}
