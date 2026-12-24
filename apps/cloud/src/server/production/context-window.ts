import 'server-only'
import { createMiddleware } from 'langchain'
import { HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages'
import {
  contentText,
  estimate,
  estimateMessage,
  estimateSystem,
  estimateTools,
} from '@/server/agent-runtime/tokens'
import { promptText } from '@/server/prompts/catalog'
import { getEnv } from '@/env'
import { SECTION_LLM_MAX_TOKENS } from './limits'

/**
 * 节级上下文预算与请求级投影（arch/05 §6）：checkpointer 里的完整历史原样保留
 * （诊断/重放可读全量），只有每次模型请求经 wrapModelCall 投影——保留连续后缀
 * 组（AI + 其全部工具回执成组不拆）+ 钉住的工作集（最近一条教师消息、最近一次
 * submit_review 的 REJECTED/REVIEW 往返、最近写工具与 read_skill 回执），其余组
 * 折成确定性摘要 HumanMessage（不调模型）。超长工具回执按 production.section.excerpt
 * 截首尾并保留关键 id。滞回：上轮保留边界仍放得下就沿用，避免每轮边界抖动。
 * 绝不写回 state、不用 RemoveMessage。
 */

export const MIN_HISTORY_TOKENS = 6_000
export const MAX_HISTORY_TOKENS = 24_000
/** 超过此字符数的工具回执投影时摘录首尾（完整回执仍在 checkpoint 历史里）。 */
export const RECEIPT_MAX_CHARS = 2_000
const RECEIPT_HEAD_RATIO = 0.6
const RECEIPT_TAIL_RATIO = 0.25
const ID_PATTERN = /[a-z]{2,6}_[a-z0-9]{4,}/g
const DIGEST_MESSAGE_ID = 'context_digest'

/**
 * 历史消息的 token 预算：窗口留给「系统提示词 + 本轮工具定义 + 1/3 窗口余量 +
 * 输出预留」后取 6k~24k 夹逼——历史可无限变长而单次请求有界。
 */
export function historyBudget(
  window: number,
  systemTokens: number,
  toolTokens: number,
  outputReserve: number = SECTION_LLM_MAX_TOKENS,
): number {
  const reserved =
    Math.max(window / 3, systemTokens + toolTokens + Math.min(16_384, window / 4)) + outputReserve
  const available = window - reserved
  return Math.max(MIN_HISTORY_TOKENS, Math.min(MAX_HISTORY_TOKENS, Math.floor(available)))
}

function extractIds(text: string): string[] {
  return [...new Set(text.match(ID_PATTERN) ?? [])]
}

/** 超长回执摘录：保留首尾与关键 id；短回执原样返回。 */
export function shortenReceipt(tool: string, text: string, maxChars: number = RECEIPT_MAX_CHARS): string {
  if (text.length <= maxChars) return text
  const headChars = Math.floor(maxChars * RECEIPT_HEAD_RATIO)
  const tailChars = Math.floor(maxChars * RECEIPT_TAIL_RATIO)
  const ids = extractIds(text).slice(0, 8)
  return promptText('production.section.excerpt', {
    tool,
    chars: String(text.length),
    ids: ids.length > 0 ? ids.join('、') : '无',
    head: text.slice(0, headChars),
    tail: text.slice(-tailChars),
  })
}

function statusOf(text: string): string {
  const first = (text.trim().split('\n')[0] ?? '').trim()
  if (!first) return '空回执'
  if (first === 'ok' || first.startsWith('ok（')) return 'ok'
  const match = first.match(/^(REJECTED|REVIEW|FATAL|CANCELED|SKIPPED|Error)/)
  if (match) return match[1]!
  return first.length > 36 ? `${first.slice(0, 36)}…` : first
}

function snippetOf(message: BaseMessage): string {
  const text = contentText((message as { content?: unknown }).content).replace(/\s+/g, ' ').trim()
  return text.length > 80 ? `${text.slice(0, 80)}…` : text
}

type ToolDigestEntry = { kind: 'tool'; tool: string; status: string; ids: string[] }
type TextDigestEntry = { kind: 'text'; text: string }
type DigestEntry = ToolDigestEntry | TextDigestEntry

type PreparedGroup = {
  index: number
  firstKey: string
  messages: BaseMessage[]
  /** 投影副本（超长工具回执摘录首尾；其余原样引用）。 */
  projected: BaseMessage[]
  rawTokens: number
  tokens: number
  digestEntries: DigestEntry[]
  submitReviewRejected: boolean
  hasWriteTool: boolean
  hasReadSkill: boolean
}

function messageKey(message: BaseMessage, index: number): string {
  const raw = message as unknown as {
    id?: unknown
    tool_call_id?: unknown
    tool_calls?: { id?: unknown }[]
  }
  if (typeof raw.id === 'string' && raw.id) return raw.id
  if (typeof raw.tool_call_id === 'string' && raw.tool_call_id) return `tool:${raw.tool_call_id}`
  const callId = raw.tool_calls?.[0]?.id
  if (typeof callId === 'string' && callId) return `call:${callId}`
  return `idx:${index}`
}

/** 把消息切成组：AI 消息与其后匹配的工具回执成组（不拆 tool_call 对）；其余单条成组。 */
function splitGroups(messages: readonly BaseMessage[]): BaseMessage[][] {
  const groups: BaseMessage[][] = []
  let current: BaseMessage[] | null = null
  let expectedToolIds = new Set<string>()
  for (const message of messages) {
    const raw = message as unknown as { tool_calls?: { id?: unknown }[]; tool_call_id?: unknown }
    if (message.getType() === 'ai') {
      current = [message]
      groups.push(current)
      expectedToolIds = new Set(
        (Array.isArray(raw.tool_calls) ? raw.tool_calls : [])
          .map((call) => call?.id)
          .filter((id): id is string => typeof id === 'string'),
      )
      continue
    }
    const toolCallId = typeof raw.tool_call_id === 'string' ? raw.tool_call_id : ''
    if (message.getType() === 'tool' && current && (expectedToolIds.size === 0 || expectedToolIds.has(toolCallId))) {
      current.push(message)
      continue
    }
    current = null
    expectedToolIds = new Set()
    groups.push([message])
  }
  return groups
}

function toolEntriesOf(messages: readonly BaseMessage[]): ToolDigestEntry[] {
  const pending: { callId: string; tool: string; matched: boolean }[] = []
  const entries: ToolDigestEntry[] = []
  for (const message of messages) {
    const raw = message as unknown as {
      tool_calls?: { id?: unknown; name?: unknown }[]
      tool_call_id?: unknown
      name?: unknown
      content?: unknown
    }
    if (Array.isArray(raw.tool_calls)) {
      for (const call of raw.tool_calls) {
        if (typeof call?.id === 'string' && typeof call?.name === 'string') {
          pending.push({ callId: call.id, tool: call.name, matched: false })
        }
      }
    }
    if (message.getType() !== 'tool') continue
    const callId = typeof raw.tool_call_id === 'string' ? raw.tool_call_id : ''
    const target = pending.find((item) => !item.matched && item.callId === callId) ?? pending.find((item) => !item.matched)
    if (target) target.matched = true
    const tool =
      target?.tool ?? (typeof raw.name === 'string' && raw.name && raw.name !== callId ? raw.name : '工具')
    const text = contentText(raw.content)
    entries.push({ kind: 'tool', tool, status: statusOf(text), ids: extractIds(text).slice(0, 4) })
  }
  for (const item of pending) {
    if (!item.matched) entries.push({ kind: 'tool', tool: item.tool, status: '未返回', ids: [] })
  }
  return entries
}

/** 组内 tool_call id → 工具名（回执自身的 name 缺失时兜底）。 */
function toolNamesByCallId(messages: readonly BaseMessage[]): Map<string, string> {
  const names = new Map<string, string>()
  for (const message of messages) {
    const calls = (message as unknown as { tool_calls?: { id?: unknown; name?: unknown }[] }).tool_calls
    if (!Array.isArray(calls)) continue
    for (const call of calls) {
      if (typeof call?.id === 'string' && typeof call?.name === 'string') names.set(call.id, call.name)
    }
  }
  return names
}

function projectMessage(message: BaseMessage, toolNames: ReadonlyMap<string, string>): BaseMessage {
  if (message.getType() !== 'tool') return message
  const raw = message as unknown as { id?: unknown; content?: unknown; name?: unknown; tool_call_id?: unknown }
  const callId = typeof raw.tool_call_id === 'string' ? raw.tool_call_id : ''
  const tool = toolNames.get(callId) ?? (typeof raw.name === 'string' && raw.name ? raw.name : '工具')
  const text = contentText(raw.content)
  // read_skill 回执是钉住的技能正文：首尾摘录会把工艺规矩拦腰截断，整段保留（包体受 registry 字节上限约束）。
  if (tool === 'read_skill' || text.length <= RECEIPT_MAX_CHARS) return message
  return new ToolMessage({
    ...(typeof raw.id === 'string' && raw.id ? { id: raw.id } : {}),
    content: shortenReceipt(tool, text),
    tool_call_id: callId,
    ...(typeof raw.name === 'string' && raw.name ? { name: raw.name } : {}),
  })
}

function prepareGroup(index: number, messages: BaseMessage[]): PreparedGroup {
  const toolEntries = toolEntriesOf(messages)
  const namesByCallId = toolNamesByCallId(messages)
  const projected = messages.map((message) => projectMessage(message, namesByCallId))
  const digestEntries: DigestEntry[] = [...toolEntries]
  for (const message of messages) {
    if (message.getType() !== 'human' && message.getType() !== 'ai') continue
    const hasToolCalls =
      message.getType() === 'ai' && ((message as unknown as { tool_calls?: unknown[] }).tool_calls?.length ?? 0) > 0
    if (hasToolCalls) continue
    const snippet = snippetOf(message)
    if (snippet) digestEntries.push({ kind: 'text', text: snippet })
  }
  const toolNames = toolEntries.map((entry) => entry.tool)
  return {
    index,
    firstKey: messageKey(messages[0]!, index),
    messages,
    projected,
    rawTokens: messages.reduce((sum, message) => sum + estimateMessage(message), 0),
    tokens: projected.reduce((sum, message) => sum + estimateMessage(message), 0),
    digestEntries,
    submitReviewRejected: toolEntries.some(
      (entry) => entry.tool === 'submit_review' && (entry.status === 'REJECTED' || entry.status === 'REVIEW'),
    ),
    hasWriteTool: toolNames.some((name) => name.startsWith('write_') || name === 'drop_figures'),
    hasReadSkill: toolNames.includes('read_skill'),
  }
}

function lastIndexOfGroup(groups: readonly PreparedGroup[], predicate: (group: PreparedGroup) => boolean): number {
  for (let index = groups.length - 1; index >= 0; index--) {
    if (predicate(groups[index]!)) return index
  }
  return -1
}

/** 钉住的工作集：最近教师消息、最近一次 REJECTED/REVIEW 评审往返、最近写工具与 read_skill 回执。 */
function pinIndices(groups: readonly PreparedGroup[]): Set<number> {
  const pins = new Set<number>()
  const add = (index: number) => {
    if (index >= 0) pins.add(index)
  }
  add(lastIndexOfGroup(groups, (group) => group.messages.some((message) => message.getType() === 'human')))
  add(lastIndexOfGroup(groups, (group) => group.submitReviewRejected))
  add(lastIndexOfGroup(groups, (group) => group.hasWriteTool))
  add(lastIndexOfGroup(groups, (group) => group.hasReadSkill))
  return pins
}

/** 确定性摘要：新到旧填预算（超预算截断并计数）；预算连表头都放不下时返回 null。 */
function buildDigest(dropped: readonly PreparedGroup[], droppedMessages: number, tokenCap: number): string | null {
  if (tokenCap <= 0) return null
  const header = promptText('production.section.digestHeader', { count: String(droppedMessages) })
  const lines = [header]
  let tokens = estimate(header)
  if (tokens > tokenCap) return null
  const ordered = dropped.flatMap((group) => group.digestEntries).reverse()
  let included = 0
  for (const entry of ordered) {
    const line =
      entry.kind === 'tool'
        ? promptText('production.section.digestTool', {
            tool: entry.tool,
            status: entry.status,
            ids: entry.ids.length > 0 ? `（${entry.ids.join('、')}）` : '',
          })
        : promptText('production.section.digestHuman', { text: entry.text })
    const cost = estimate(line) + 1
    if (tokens + cost > tokenCap) break
    lines.push(line)
    tokens += cost
    included++
  }
  const omitted = ordered.length - included
  if (omitted > 0) {
    const line = promptText('production.section.digestOmitted', { count: String(omitted) })
    const cost = estimate(line) + 1
    if (tokens + cost <= tokenCap) {
      lines.push(line)
      tokens += cost
    }
  }
  const text = lines.join('\n')
  return estimate(text) <= tokenCap ? text : null
}

export type ContextPlan = {
  /** 本次请求下发的消息（压缩时是新数组；不压缩时就是传入数组本身）。 */
  messages: BaseMessage[]
  /** 丢弃组的确定性摘要；未压缩为 null。 */
  digest: string | null
  keptMessages: number
  droppedMessages: number
  keptGroups: number
  droppedGroups: number
  /** 投影后全部消息的估算 token（含摘要）。 */
  estimatedTokens: number
  /** 首个被保留的连续后缀组的标识（滞回边界）：下轮传回来避免边界抖动。 */
  boundaryId: string | null
}

export type PlanContextOptions = {
  /** 上一轮的 boundaryId。 */
  previousBoundary?: string | null
}

/**
 * 请求级上下文投影（纯函数）：不超预算返回原消息；超预算保留连续后缀组 +
 * 钉住工作集，其余折成确定性摘要。previousBoundary 仍放得下时沿用上轮边界。
 */
export function planContext(
  messages: readonly BaseMessage[],
  budget: number,
  options: PlanContextOptions = {},
): ContextPlan {
  const source = messages as BaseMessage[]
  const groups = splitGroups(source)
  if (groups.length === 0) {
    return {
      messages: source,
      digest: null,
      keptMessages: 0,
      droppedMessages: 0,
      keptGroups: 0,
      droppedGroups: 0,
      estimatedTokens: 0,
      boundaryId: null,
    }
  }
  const prepared = groups.map((group, index) => prepareGroup(index, group))
  const rawTotal = prepared.reduce((sum, group) => sum + group.rawTokens, 0)
  const pinned = pinIndices(prepared)

  const projectionOf = (kept: ReadonlySet<number>, suffixStart: number): ContextPlan | null => {
    const keptList = [...kept].sort((a, b) => a - b)
    const dropped = prepared.filter((group) => !kept.has(group.index))
    const keptMessages = keptList.reduce((sum, index) => sum + prepared[index]!.messages.length, 0)
    const droppedMessages = dropped.reduce((sum, group) => sum + group.messages.length, 0)
    const unchanged = dropped.length === 0 && rawTotal <= budget
    const keptTokens = unchanged
      ? rawTotal
      : keptList.reduce((sum, index) => sum + prepared[index]!.tokens, 0)
    let digest: string | null = null
    if (dropped.length > 0) {
      digest = buildDigest(dropped, droppedMessages, budget - keptTokens)
      if (!digest) return null
    }
    const estimatedTokens = keptTokens + (digest ? estimate(digest) + 4 : 0)
    if (estimatedTokens > budget) return null
    const keptMessagesList: BaseMessage[] = []
    for (const index of keptList) {
      keptMessagesList.push(...(unchanged ? prepared[index]!.messages : prepared[index]!.projected))
    }
    const outMessages = unchanged
      ? source
      : digest
        ? [new HumanMessage({ id: DIGEST_MESSAGE_ID, content: digest }), ...keptMessagesList]
        : keptMessagesList
    return {
      messages: outMessages,
      digest,
      keptMessages,
      droppedMessages,
      keptGroups: keptList.length,
      droppedGroups: dropped.length,
      estimatedTokens,
      boundaryId: suffixStart < prepared.length ? (prepared[suffixStart]?.firstKey ?? null) : null,
    }
  }

  // 滞回：上轮保留边界还在、且按它投影仍放得下 → 沿用（避免每轮边界来回抖）。
  if (options.previousBoundary) {
    const boundaryIndex = prepared.findIndex((group) => group.firstKey === options.previousBoundary)
    if (boundaryIndex >= 0) {
      const kept = new Set(pinned)
      for (let index = boundaryIndex; index < prepared.length; index++) kept.add(index)
      const candidate = projectionOf(kept, boundaryIndex)
      if (candidate) return candidate
    }
  }

  // 正常：从「只留钉住组」逐步向前扩连续后缀，直到再加一组就放不下。
  let best: ContextPlan | null = null
  for (let start = prepared.length; start >= 0; start--) {
    const kept = new Set(pinned)
    for (let index = start; index < prepared.length; index++) kept.add(index)
    const candidate = projectionOf(kept, start)
    if (!candidate) break
    best = candidate
  }
  if (best) return best
  return {
    messages: source,
    digest: null,
    keptMessages: source.length,
    droppedMessages: 0,
    keptGroups: prepared.length,
    droppedGroups: 0,
    estimatedTokens: rawTotal,
    boundaryId: prepared[0]?.firstKey ?? null,
  }
}

function systemTextOf(request: unknown): string {
  const raw = request as { systemMessage?: { content?: unknown }; systemPrompt?: unknown }
  if (raw?.systemMessage) return contentText(raw.systemMessage.content)
  return typeof raw?.systemPrompt === 'string' ? raw.systemPrompt : ''
}

function sectionIdOf(systemText: string): string {
  return systemText.match(/section_id=([\w-]+)/)?.[1] ?? '-'
}

/**
 * 节级上下文投影中间件：wrapModelCall 只改本次请求的 messages（不写 checkpoint）。
 * 每次调用打一行结构化日志：[context] section=… msgs=…→… est=… budget=… dropped=…。
 */
export function createSectionContextMiddleware(options?: { window?: number }) {
  let previousBoundary: string | null = null
  return createMiddleware({
    name: 'SectionContextMiddleware',
    wrapModelCall: async (request, handler) => {
      const windowTokens = options?.window ?? getEnv().SECTION_CONTEXT_WINDOW
      const systemText = systemTextOf(request)
      const systemTokens = estimateSystem(systemText)
      const toolTokens = estimateTools((request.tools ?? []) as unknown[])
      const budget = historyBudget(windowTokens, systemTokens, toolTokens)
      const messages = request.messages ?? []
      const plan = planContext(messages, budget, { previousBoundary })
      previousBoundary = plan.boundaryId ?? previousBoundary
      const totalEstimate = systemTokens + toolTokens + plan.estimatedTokens
      console.log(
        `[context] section=${sectionIdOf(systemText)} msgs=${messages.length}→${plan.messages.length} est=${totalEstimate} budget=${budget} dropped=${plan.droppedMessages}`,
      )
      return handler({ ...request, messages: plan.messages })
    },
  })
}
