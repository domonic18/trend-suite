import { AGENT_EVENT_KIND, type AgentMessageView } from '@trend-suite/contracts'

/**
 * 渲染前折叠（arch/08 §6）：todo 由页首 TodoPanel 承载不进流。
 *
 * 生产阶段的步级事件（带 sectionId/step）折成**单行步条目**：条目在流里
 * 按**到达顺序**落位（严格时间序，不按节/步重排——分组的职责由流尾进度
 * ledger 承担，流水只回答「先后发生了什么」）。同 (节,步) 的回灌重跑**原地
 * 更新同一条目**（对齐行业 Agent 的 in-place update）：单行摘要是最新状态，
 * 之前的失败尝试收进条目展开区，不再平级成卡。对话消息（user/assistant/
 * question/answer）与 plan_approved 是硬切边界：切后同 (节,步) 是新条目。
 *
 * 不带 sectionId/step 的事件（方案期、控制动作、旧数据）保持原相邻折叠。
 */
export type StepEntryState = 'running' | 'done' | 'failed' | 'pending_manual'

export type ChatItem =
  | { kind: 'message'; message: AgentMessageView }
  | { kind: 'events'; events: AgentMessageView[]; hasErr: boolean }
  | { kind: 'divider'; label: string; messageId: string }
  | {
      kind: 'stepEntry'
      /** `${段序}:${sectionId}:${step}`——段内同键原地更新（单条目承载全部尝试）。 */
      key: string
      sectionId: string
      sectionTitle: string | null
      step: number
      events: AgentMessageView[]
      hasErr: boolean
      /** 该 (节,步) 最后一条状态事件决定单行摘要的状态。 */
      state: StepEntryState
    }
  | {
      kind: 'summaryCard'
      message: AgentMessageView
      completed: number | null
      total: number | null
      suspended: { sectionId: string; title: string | null }[]
    }

export const STEP_STATUS_KINDS: ReadonlySet<string> = new Set([
  AGENT_EVENT_KIND.stepRunning,
  AGENT_EVENT_KIND.stepDone,
  AGENT_EVENT_KIND.stepFailed,
  AGENT_EVENT_KIND.stepPendingManual,
])

export function stateOf(kind: string): StepEntryState {
  switch (kind) {
    case AGENT_EVENT_KIND.stepDone:
      return 'done'
    case AGENT_EVENT_KIND.stepFailed:
      return 'failed'
    case AGENT_EVENT_KIND.stepPendingManual:
      return 'pending_manual'
    default:
      return 'running'
  }
}

function isStepEvent(message: AgentMessageView): message is AgentMessageView & {
  role: 'event'
  sectionId: string
  step: number
} {
  return (
    message.role === 'event' &&
    (STEP_STATUS_KINDS.has(message.kind) || message.kind === AGENT_EVENT_KIND.modelCall) &&
    typeof message.sectionId === 'string' &&
    typeof message.step === 'number'
  )
}

type StepEntryItem = Extract<ChatItem, { kind: 'stepEntry' }>

export function foldChatItems(messages: AgentMessageView[]): ChatItem[] {
  const out: ChatItem[] = []
  let plainBuffer: AgentMessageView[] = []
  // 段内（两次硬切之间）的步条目：key → 条目，位置固定在首次出现处。
  // key 带段序号：硬切后同 (节,步) 的新条目 key 不与切前冲突（React key 唯一）。
  let segment = 0
  let entries = new Map<string, StepEntryItem>()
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
  const flushSegment = () => {
    flushPlain()
    entries = new Map()
    segment += 1
  }

  for (const message of messages) {
    if (message.role === 'todo') continue // TodoPanel 渲染最新一份；不打断事件组（todo 与 event 交错是常态）
    if (message.role === 'event') {
      if (message.kind === AGENT_EVENT_KIND.planApproved) {
        flushSegment()
        out.push({ kind: 'divider', label: '本轮制作开始', messageId: message.id })
        out.push({ kind: 'message', message })
        continue
      }
      if (isStepEvent(message)) {
        const known = titleBySection.get(message.sectionId)
        if (message.sectionTitle || known === undefined) {
          titleBySection.set(message.sectionId, message.sectionTitle ?? known ?? null)
        }
        const key = `${segment}:${message.sectionId}:${message.step}`
        let entry = entries.get(key)
        if (!entry) {
          // 新条目插进线性流之前，先把夹在中间的普通事件落位（保持相对顺序）。
          flushPlain()
          entry = {
            kind: 'stepEntry',
            key,
            sectionId: message.sectionId,
            sectionTitle: message.sectionTitle ?? titleBySection.get(message.sectionId) ?? null,
            step: message.step,
            events: [],
            hasErr: false,
            state: stateOf(message.kind),
          }
          entries.set(key, entry)
          out.push(entry)
        } else if (plainBuffer.length > 0) {
          // 条目已在流里而普通事件在条目存活期到达：先落位普通事件（排在条目
          // 开始之后、后续条目之前），否则会堆到段尾、压乱到达顺序。
          flushPlain()
        }
        entry.events.push(message)
        if (message.level === 'err') entry.hasErr = true
        if (STEP_STATUS_KINDS.has(message.kind)) entry.state = stateOf(message.kind)
        continue
      }
      if (
        message.kind === AGENT_EVENT_KIND.productionCompleted &&
        typeof message.completed === 'number' &&
        typeof message.total === 'number'
      ) {
        flushSegment()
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
    // 对话消息：硬切边界。
    flushSegment()
    out.push({ kind: 'message', message })
  }
  flushSegment()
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

// ---------------------------------------------------------------- 进度 ledger

export type LedgerStepState = StepEntryState

export type LedgerSection = {
  sectionId: string
  title: string | null
  /** 步 1..9 → 最新状态；不出现的步是未开始。 */
  steps: Map<number, { state: LedgerStepState; since: string }>
}

export type SectionLedger = {
  /** 节首次出现序。 */
  sections: LedgerSection[]
  /** 还在跑的 (节,步) 数——心跳门控与计时器开关用。 */
  runningCount: number
}

/**
 * 进度 ledger 数据源（arch/08 §6，对齐行业 Agent 的 progress ledger）：
 * **全量 messages** 里每 (节,步) 取最后一条状态事件——终态到达即就地翻牌，
 * running 表示进行中。120 条窗口会把边缘 running/早期 done 裁掉，必须喂全量。
 * 与流水条目分属两个视图：ledger 回答「每节到了哪一步」（分组、就地更新、
 * 完成后保留），流水回答「先后发生了什么」（严格时间序）。
 */
export function sectionLedger(messages: AgentMessageView[]): SectionLedger | null {
  const order: LedgerSection[] = []
  const byId = new Map<string, LedgerSection>()
  const lastByStep = new Map<string, { state: LedgerStepState; since: string }>()
  for (const message of messages) {
    if (message.role !== 'event' || !STEP_STATUS_KINDS.has(message.kind)) continue
    if (typeof message.sectionId !== 'string' || typeof message.step !== 'number') continue
    let section = byId.get(message.sectionId)
    if (!section) {
      section = { sectionId: message.sectionId, title: message.sectionTitle ?? null, steps: new Map() }
      byId.set(message.sectionId, section)
      order.push(section)
    } else if (message.sectionTitle && !section.title) {
      section.title = message.sectionTitle
    }
    section.steps.set(message.step, { state: stateOf(message.kind), since: message.createdAt })
    lastByStep.set(`${message.sectionId}:${message.step}`, { state: stateOf(message.kind), since: message.createdAt })
  }
  if (order.length === 0) return null
  let runningCount = 0
  for (const info of lastByStep.values()) {
    if (info.state === 'running') runningCount += 1
  }
  return { sections: order, runningCount }
}

/**
 * 条目展开区的尝试分组：每次「终态之后又见 step_running」开一组新尝试。
 * running 行本身不进展开区（噪声），model_call 与终态事件按序保留。
 */
export function splitAttempts(events: AgentMessageView[]): AgentMessageView[][] {
  const groups: AgentMessageView[][] = []
  let current: AgentMessageView[] | null = null
  let settled = false
  for (const event of events) {
    if (event.role !== 'event') continue
    if (!current) {
      current = []
      groups.push(current)
    }
    if (event.kind === AGENT_EVENT_KIND.stepRunning) {
      if (settled) {
        current = []
        groups.push(current)
        settled = false
      }
      continue
    }
    if (STEP_STATUS_KINDS.has(event.kind)) settled = true
    current.push(event)
  }
  return groups
}
