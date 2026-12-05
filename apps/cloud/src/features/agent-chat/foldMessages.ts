import { AGENT_EVENT_KIND, type AgentEventKind, type AgentMessageView } from '@trend-suite/contracts'

/**
 * 渲染前折叠（arch/08 §6）：todo 由页首 TodoPanel 承载不进流。
 *
 * 生产阶段的步级事件（带 sectionId/step）聚成**步活动卡**：对话消息
 * （user/assistant/question/answer）与 plan_approved 是硬切边界；段内
 * 按「节首次出现序 → 步 1..9 → 尝试次序」聚类——节间并行的事件流
 * 交错到达，摊平后仍按节成块，教师读到的是「这一节的九步」而不是
 * 时间线噪声。回灌重跑同 (节,步) 会产生多张卡（一次尝试一张），
 * 前面失败的尝试在后续成功时折叠弱化。
 *
 * 不带 sectionId/step 的事件（方案期、控制动作、旧数据）保持原相邻折叠。
 */
export type StepCardState = 'running' | 'done' | 'failed' | 'pending_manual'

export type ChatItem =
  | { kind: 'message'; message: AgentMessageView }
  | { kind: 'events'; events: AgentMessageView[]; hasErr: boolean }
  | { kind: 'divider'; label: string; messageId: string }
  | {
      kind: 'stepCard'
      key: string
      sectionId: string
      sectionTitle: string | null
      step: number
      /** 第几次尝试（0 起；窗口边缘看不到首个 step_running 时按 0 容错）。 */
      attempt: number
      events: AgentMessageView[]
      hasErr: boolean
      /** 该次尝试内最后一条状态事件决定。 */
      state: StepCardState
      /** 后续尝试成功时，本次失败的尝试折叠弱化。 */
      superseded: boolean
    }
  | {
      kind: 'summaryCard'
      message: AgentMessageView
      completed: number | null
      total: number | null
      suspended: { sectionId: string; title: string | null }[]
    }

const STEP_STATUS_KINDS: ReadonlySet<string> = new Set([
  AGENT_EVENT_KIND.stepRunning,
  AGENT_EVENT_KIND.stepDone,
  AGENT_EVENT_KIND.stepFailed,
  AGENT_EVENT_KIND.stepPendingManual,
])

function stateOf(kind: string): StepCardState {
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

type StepCardItem = Extract<ChatItem, { kind: 'stepCard' }>

export function foldChatItems(messages: AgentMessageView[]): ChatItem[] {
  const out: ChatItem[] = []
  let plainBuffer: AgentMessageView[] = []
  // 段内（两次硬切之间）的步卡聚簇：Map 保序 = 节首次出现序。
  let sectionOrder = new Map<string, string | null>()
  let cardsByKey = new Map<string, StepCardItem[]>()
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
  const flushCards = () => {
    for (const [sectionId] of sectionOrder) {
      for (let step = 1; step <= 9; step += 1) {
        const cards = cardsByKey.get(`${sectionId}:${step}`)
        if (!cards) continue
        const settled = cards[cards.length - 1]!.state === 'done'
        for (const card of cards) {
          card.superseded = settled && card !== cards[cards.length - 1]
        }
        out.push(...cards)
      }
    }
    sectionOrder = new Map()
    cardsByKey = new Map()
  }
  const flushSegment = () => {
    flushPlain()
    flushCards()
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
        if (!sectionOrder.has(message.sectionId)) {
          sectionOrder.set(message.sectionId, message.sectionTitle ?? null)
        }
        const known = titleBySection.get(message.sectionId)
        if (message.sectionTitle || known === undefined) {
          titleBySection.set(message.sectionId, message.sectionTitle ?? known ?? null)
        }
        const key = `${message.sectionId}:${message.step}`
        const cards = cardsByKey.get(key) ?? []
        if (cardsByKey.has(key) === false) cardsByKey.set(key, cards)
        let card = cards[cards.length - 1]
        if (message.kind === AGENT_EVENT_KIND.stepRunning && card && card.state !== 'running') {
          // 上一次尝试已终态、又见 step_running → 回灌重跑，开新卡（一次尝试一张）。
          card = undefined
        }
        if (!card) {
          // 新卡插进线性流之前，先把夹在中间的普通事件落位（保持相对顺序）。
          flushPlain()
          card = {
            kind: 'stepCard',
            key,
            sectionId: message.sectionId,
            sectionTitle: message.sectionTitle ?? null,
            step: message.step,
            attempt: cards.length,
            events: [],
            hasErr: false,
            state: stateOf(message.kind),
            superseded: false,
          }
          cards.push(card)
        }
        card.events.push(message)
        if (message.level === 'err') card.hasErr = true
        if (STEP_STATUS_KINDS.has(message.kind)) card.state = stateOf(message.kind)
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

// ---------------------------------------------------------------- 流尾实时块

export type LiveStep = {
  sectionId: string
  sectionTitle: string | null
  step: number
  /** step_running 事件的时刻（计时起点）。 */
  since: Date
}

/**
 * 还在跑的步（流尾实时块数据源）：**全量 messages** 里每个 (节,步) 的最后一条
 * 状态事件仍是 step_running 即视为进行中——终态事件（done/failed/pending_manual）
 * 到达即自然消失，无需单独清理。注意喂全量而非 120 条窗口，否则窗口边缘的
 * running 步会从实时块里闪失。
 */
export function runningSteps(messages: AgentMessageView[]): LiveStep[] {
  const lastStatus = new Map<string, AgentMessageView>()
  for (const message of messages) {
    if (message.role !== 'event' || !STEP_STATUS_KINDS.has(message.kind)) continue
    if (typeof message.sectionId !== 'string' || typeof message.step !== 'number') continue
    lastStatus.set(`${message.sectionId}:${message.step}`, message)
  }
  const live: LiveStep[] = []
  for (const message of lastStatus.values()) {
    if (message.role !== 'event' || message.kind !== AGENT_EVENT_KIND.stepRunning) continue
    live.push({
      sectionId: message.sectionId as string,
      sectionTitle: (message.sectionTitle as string | null | undefined) ?? null,
      step: message.step as number,
      since: new Date(message.createdAt),
    })
  }
  return live
}
