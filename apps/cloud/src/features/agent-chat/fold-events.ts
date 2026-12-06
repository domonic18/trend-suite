import {
  AGENT_EVENT_KIND,
  AGENT_NOTE_KIND,
  type AgentEventView,
  type AgentLiveTurnView,
  type AgentToolOp,
} from '@trend-suite/contracts'

/**
 * 渲染前折叠（arch/08 v9 §6）：transcript 单源——界面 = fold(events) ⊕ live。
 *
 * 事件按 runId 归拢成 Assistant 轮次块（chat 每轮一块；production 每节一块）：
 * 块内 = 执行计划（plan ⊕ plan_item 推导勾选）+ 活动行（思考 / 工具统一形态）
 * + 中间叙述 + 确认卡，严格时间序；收口块（run_ended 已落）活动段折叠成
 * 「工作了 X · N 步」。live 覆盖层并进**未收口**的同 runId 块（流式正文 /
 * 思考 / 在途工具行），没有可并的块就在流尾补一个进行中块。
 *
 * 系统留痕（note）：相邻折叠成一组；节挂起 / 失败（可重试）单独成行挂
 * 就地重试，production_completed 升级成小结卡，plan_approved 前插阶段分界。
 */

/** 清单项（plan ⊕ plan_item 推导）：待办 / 进行中 / 完成 / 跳过。 */
export type PlanItem = { id: string; label: string; state: 'pending' | 'active' | 'done' | 'skipped' }

export type PlanView = { title: string | null; items: PlanItem[] }

/** 活动行（思考 / 工具统一形态）；live=true 的行来自覆盖层（尚未收口成事件）。 */
export type ActivityRow = {
  key: string
  kind: 'thinking' | 'tool'
  label: string
  op: AgentToolOp | null
  argsSummary: string | null
  resultSummary: string | null
  /** 思考行的展开内容（思考文本）。 */
  detail: string | null
  status: 'running' | 'ok' | 'err'
  durationMs: number | null
  /** 工具行与 live 工具行按 callId 去重（收口事件取代在途行）。 */
  callId: string | null
  live: boolean
}

/** 按 kind 收窄的单款事件（块内/平铺条目只携带对应款，渲染端免再判别）。 */
type EventOf<K extends AgentEventView['kind']> = Extract<AgentEventView, { kind: K }>

export type RunEntry =
  | { kind: 'plan'; plan: PlanView }
  | { kind: 'activity'; row: ActivityRow }
  | { kind: 'assistant'; event: EventOf<'assistant_message'> }
  | { kind: 'ask'; event: EventOf<'ask'> }
  | { kind: 'answer'; event: EventOf<'answer'> }
  | { kind: 'note'; event: EventOf<'note'> }

export type RunBlock = {
  runId: string
  runKind: 'plan' | 'production' | null
  sectionTitle: string | null
  startedAt: string
  /** 严格时间序的块内容（plan 整单替换在原位）。 */
  entries: RunEntry[]
  /** run_ended 事件；null = 轮次还在跑（或窗口外的历史轮）。 */
  ended: Extract<AgentEventView, { kind: 'run_ended' }> | null
  /** 活动行合计（折叠头「N 步」）：thinking + tool，含 live 行。 */
  steps: number
  /** 已收口活动行的耗时合计。 */
  durationMs: number
  /** live 覆盖层并入的流式正文（未收口块才有）。 */
  liveText: string
  liveActive: boolean
}

export type FoldItem =
  | { kind: 'user'; event: EventOf<'user_message'> }
  | { kind: 'run'; block: RunBlock }
  | { kind: 'assistant'; event: EventOf<'assistant_message'> }
  | { kind: 'ask'; event: EventOf<'ask'> }
  | { kind: 'answer'; event: EventOf<'answer'> }
  | { kind: 'note'; event: EventOf<'note'> }
  | { kind: 'notes'; events: EventOf<'note'>[]; hasErr: boolean }
  | { kind: 'divider'; label: string; eventId: string }
  | { kind: 'summary'; event: EventOf<'note'> }

export function foldEvents(
  events: AgentEventView[],
  live: AgentLiveTurnView | null = null,
): FoldItem[] {
  const out: FoldItem[] = []
  const blocks = new Map<string, RunBlock>()
  let noteBuffer: EventOf<'note'>[] = []

  const flushNotes = () => {
    if (noteBuffer.length === 0) return
    out.push({ kind: 'notes', events: noteBuffer, hasErr: noteBuffer.some((n) => n.level === 'err') })
    noteBuffer = []
  }

  const blockOf = (event: AgentEventView): RunBlock => {
    const runId = event.runId!
    let block = blocks.get(runId)
    if (!block) {
      block = {
        runId,
        runKind: null,
        sectionTitle: null,
        startedAt: event.createdAt,
        entries: [],
        ended: null,
        steps: 0,
        durationMs: 0,
        liveText: '',
        liveActive: false,
      }
      blocks.set(runId, block)
      flushNotes()
      out.push({ kind: 'run', block })
    }
    return block
  }

  for (const event of events) {
    // 有 runId 的事件一律归块（块在首个事件的位置上，内容时间序）。
    if (event.runId !== null) {
      const block = blockOf(event)
      switch (event.kind) {
        case AGENT_EVENT_KIND.runStarted:
          block.runKind = event.runKind
          block.sectionTitle = event.sectionTitle
          break
        case AGENT_EVENT_KIND.runEnded:
          block.ended = event
          break
        case AGENT_EVENT_KIND.plan: {
          // 整单替换同 run 前单：在原位换内容，勾选状态重置。
          const fresh: PlanView = {
            title: event.title,
            items: event.items.map((item) => ({ id: item.id, label: item.label, state: 'pending' })),
          }
          const existing = block.entries.find((entry) => entry.kind === 'plan')
          if (existing && existing.kind === 'plan') existing.plan = fresh
          else block.entries.push({ kind: 'plan', plan: fresh })
          break
        }
        case AGENT_EVENT_KIND.planItem: {
          // 勾选状态打到块内**最新一份**清单上。
          for (let i = block.entries.length - 1; i >= 0; i -= 1) {
            const entry = block.entries[i]!
            if (entry.kind !== 'plan') continue
            const item = entry.plan.items.find((candidate) => candidate.id === event.itemId)
            if (item) item.state = event.state
            break
          }
          break
        }
        case AGENT_EVENT_KIND.thinking:
          block.entries.push({ kind: 'activity', row: rowOfThinking(event) })
          break
        case AGENT_EVENT_KIND.toolCall:
          block.entries.push({ kind: 'activity', row: rowOfTool(event) })
          break
        case AGENT_EVENT_KIND.assistantMessage:
          block.entries.push({ kind: 'assistant', event })
          break
        case AGENT_EVENT_KIND.ask:
          block.entries.push({ kind: 'ask', event })
          break
        case AGENT_EVENT_KIND.answer:
          block.entries.push({ kind: 'answer', event })
          break
        case AGENT_EVENT_KIND.note:
          block.entries.push({ kind: 'note', event })
          break
        default:
          break
      }
      continue
    }

    // 无 runId：教师消息 / 散叙述 / 服务端补发卡 / 系统留痕，按时间序平铺。
    switch (event.kind) {
      case AGENT_EVENT_KIND.userMessage:
        flushNotes()
        out.push({ kind: 'user', event })
        break
      case AGENT_EVENT_KIND.assistantMessage:
        flushNotes()
        out.push({ kind: 'assistant', event })
        break
      case AGENT_EVENT_KIND.ask:
        flushNotes()
        out.push({ kind: 'ask', event })
        break
      case AGENT_EVENT_KIND.answer:
        flushNotes()
        out.push({ kind: 'answer', event })
        break
      case AGENT_EVENT_KIND.note:
        if (event.noteKind === AGENT_NOTE_KIND.productionCompleted) {
          flushNotes()
          out.push({ kind: 'summary', event })
        } else if (event.noteKind === AGENT_NOTE_KIND.planApproved) {
          flushNotes()
          out.push({ kind: 'divider', label: '本轮制作开始', eventId: event.id })
          out.push({ kind: 'note', event })
        } else if (event.retryable) {
          // 挂起 / 失败节：单独成行，就地重试入口直接可见，不折进组里。
          flushNotes()
          out.push({ kind: 'note', event })
        } else {
          noteBuffer.push(event)
        }
        break
      default:
        break
    }
  }
  flushNotes()

  // live 并块：只并进未收口的同 runId 块；在途工具行按 callId 与事件行去重。
  if (live && (live.text.length > 0 || live.thinking.length > 0 || live.tools.length > 0)) {
    let target: RunBlock | null = null
    for (const block of blocks.values()) {
      if (!block.ended && live.runId !== null && block.runId === live.runId) {
        target = block
        break
      }
    }
    if (!target) {
      // run_started 还没进窗口（或 chat 轮 live 行先到）：流尾补一个进行中块。
      target = {
        runId: live.runId ?? 'live',
        runKind: null,
        sectionTitle: null,
        startedAt: live.updatedAt,
        entries: [],
        ended: null,
        steps: 0,
        durationMs: 0,
        liveText: '',
        liveActive: false,
      }
      out.push({ kind: 'run', block: target })
    }
    target.liveActive = true
    target.liveText = live.text
    if (live.thinking.length > 0) {
      target.entries.push({
        kind: 'activity',
        row: {
          key: `${target.runId}:live-thinking`,
          kind: 'thinking',
          label: '思考中…',
          op: null,
          argsSummary: null,
          resultSummary: null,
          detail: live.thinking,
          status: 'running',
          durationMs: null,
          callId: null,
          live: true,
        },
      })
    }
    const seen = new Set<string>()
    for (const entry of target.entries) {
      if (entry.kind === 'activity' && entry.row.callId !== null) seen.add(entry.row.callId)
    }
    for (const tool of live.tools) {
      if (seen.has(tool.callId)) continue
      target.entries.push({
        kind: 'activity',
        row: {
          key: `${target.runId}:${tool.callId}`,
          kind: 'tool',
          label: tool.label,
          op: tool.op,
          argsSummary: tool.argsSummary,
          resultSummary: null,
          detail: null,
          status: tool.status,
          durationMs: tool.durationMs,
          callId: tool.callId,
          live: true,
        },
      })
    }
  }

  for (const block of blocks.values()) {
    let steps = 0
    let durationMs = 0
    for (const entry of block.entries) {
      if (entry.kind !== 'activity') continue
      steps += 1
      if (!entry.row.live) durationMs += entry.row.durationMs ?? 0
    }
    block.steps = steps
    block.durationMs = durationMs
  }
  return out
}

function rowOfThinking(event: Extract<AgentEventView, { kind: 'thinking' }>): ActivityRow {
  return {
    key: event.id,
    kind: 'thinking',
    label: formatThought(event.durationMs),
    op: null,
    argsSummary: null,
    resultSummary: null,
    detail: event.text,
    status: 'ok',
    durationMs: event.durationMs,
    callId: null,
    live: false,
  }
}

function rowOfTool(event: Extract<AgentEventView, { kind: 'tool_call' }>): ActivityRow {
  return {
    key: event.id,
    kind: 'tool',
    label: event.label,
    op: event.op,
    argsSummary: event.argsSummary,
    resultSummary: event.resultSummary,
    detail: null,
    status: event.ok ? 'ok' : 'err',
    durationMs: event.durationMs,
    callId: event.callId,
    live: false,
  }
}

/** 思考行标签：思考 N 秒（0 秒不带数）。 */
function formatThought(durationMs: number): string {
  return durationMs > 0 ? `思考 ${Math.max(1, Math.round(durationMs / 1000))} 秒` : '思考'
}

/** 时长的人话（折叠头「工作了 X」与活动行耗时列共用）。 */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  const rest = String(seconds % 60).padStart(2, '0')
  return `${minutes} 分 ${rest} 秒`
}

/** answer 事件回指：askId → 教师所选（锁定确认卡 + 已选附言）。 */
export function answersOf(events: AgentEventView[]): Map<string, { optionIndex: number; label: string; note: string | null }> {
  const index = new Map<string, { optionIndex: number; label: string; note: string | null }>()
  for (const event of events) {
    if (event.kind === AGENT_EVENT_KIND.answer) {
      index.set(event.askId, { optionIndex: event.optionIndex, label: event.label, note: event.note })
    }
  }
  return index
}

/** 线程里有没有「对话」（user / assistant / ask）——空态判定。 */
export function hasDialogue(events: AgentEventView[]): boolean {
  return events.some(
    (event) =>
      event.kind === AGENT_EVENT_KIND.userMessage ||
      event.kind === AGENT_EVENT_KIND.assistantMessage ||
      event.kind === AGENT_EVENT_KIND.ask,
  )
}
