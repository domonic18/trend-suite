import 'server-only'
import { ToolMessage, type BaseMessage } from '@langchain/core/messages'
import { AGENT_TOOLS, type AgentToolMeta } from '@trend-suite/contracts'
import { createMiddleware } from 'langchain'
import { promptText } from '@/server/prompts/catalog'

/**
 * 节级工具渐进披露（arch/05 §6）：18 个内置工具 + 全部外部 MCP 工具此前每次
 * 请求全量下发 schema 与 description（实测固定开销 ~43,008 字符 / 请求，约
 * 17–20k tokens）。这里把证据类只读工具、评审与加载器留作常驻核心，重型写工具
 * 与 MCP 工具默认折叠进菜单；模型先调 load_tools 按查询或工具名加载，中间件从
 * 消息历史里校验回执后，后续请求才把对应 schema 发给模型。
 *
 * 校验是确定性的：load_tools 的回执必须与 loadToolsResult(entries, args) 规范
 * JSON 相等——伪造或注入的「已加载」ToolMessage 不展开任何工具。
 */

export const LOAD_TOOLS_NAME = 'load_tools'

type ToolDirectoryGroup = 'core' | 'write'

type ToolDirectoryMeta = { when: string; group: ToolDirectoryGroup }

/**
 * 目录条目（工具名的单一登记）：label 复用 AGENT_TOOLS[name].label，不重复文案
 * 来源；when 写清触发场景，拼进提示词菜单与检索文本。顺序即菜单顺序。
 */
export const TOOL_DIRECTORY: Record<string, ToolDirectoryMeta> = {
  // ---- 常驻核心：证据只读工具 + 评审 + 加载器
  search_source_units: { group: 'core', when: '按关键词检索本课程素材证据单元（原话 / 要点 / 画面）' },
  read_source_unit: { group: 'core', when: '通读一个素材单元的转写全文（按字符窗口分页）' },
  list_concepts: { group: 'core', when: '查看本课程术语表（术语 / 别名 / 定义）' },
  list_case_stocks: { group: 'core', when: '查看本节已落库案例股清单' },
  list_figures: { group: 'core', when: '查看本节已落库图示 id 与说明' },
  list_widgets: { group: 'core', when: '查看本节已落库课件清单' },
  list_trading_days: { group: 'core', when: '查某只案例股区间内的真实交易日' },
  preview_case_bars: { group: 'core', when: '查看本节案例股真实 K 线（含 ma60）' },
  preview_kline: { group: 'core', when: '按 generator + seed + bars 预演生成器 K 线走势' },
  submit_review: { group: 'core', when: '提交本节评审结论（最后一个动作）' },
  [LOAD_TOOLS_NAME]: { group: 'core', when: '按中文查询或工具名加载默认折叠的重型写工具' },
  read_skill: { group: 'core', when: '按 id 读工艺技能正文（写正文 / 图示 / 课件前先读对应技能）' },
  // ---- 默认折叠：重型写入工具（按工序顺序列菜单）
  write_section_design: {
    group: 'write',
    when: '写本节教学设计（目标 / 带走的判断 / 讲授顺序 / 图示与课件计划；动笔写任何产物前先写）',
  },
  write_case_stocks: { group: 'write', when: '写本节案例股清单（2–4 只，落库并同步行情）' },
  write_figure_spec: { group: 'write', when: '写教学图示规格（关键帧 / 示意图 / 矢量图 / 装饰图）' },
  write_replay_widget: { group: 'write', when: '写逐根回放课件（bar-replay-decision）' },
  drop_figures: { group: 'write', when: '删除本节未被正文 / 课件引用的已落库图示' },
  write_section_draft: { group: 'write', when: '写本节教材正文（DSL 成篇）' },
  write_widgets: { group: 'write', when: '写其余 10 类互动课件（批量）' },
  write_interactive_artifact: { group: 'write', when: '写互动实验脚本（可选产物，沙箱内运行）' },
}

export const CORE_TOOLS: ReadonlySet<string> = new Set(
  Object.entries(TOOL_DIRECTORY)
    .filter(([, meta]) => meta.group === 'core')
    .map(([name]) => name),
)

export const DEFERRED_TOOLS: ReadonlySet<string> = new Set(
  Object.entries(TOOL_DIRECTORY)
    .filter(([, meta]) => meta.group === 'write')
    .map(([name]) => name),
)

export type ToolDirectoryEntry = {
  name: string
  label: string
  when: string
  group: ToolDirectoryGroup | 'mcp'
  description: string
}

/** 入参只需 name / description（DynamicStructuredTool 与测试替身都满足）。 */
export type ToolDirectoryTool = { name: string; description?: string }

const DESCRIPTION_SCAN_CHARS = 400

function isMcpToolName(name: string): boolean {
  return name.startsWith('mcp_')
}

/**
 * 从实际下发的工具清单派生目录条目：内置工具必须有 AGENT_TOOLS 与 TOOL_DIRECTORY
 * 登记（新增工具漏登记即抛错）；MCP 工具（mcp_*）一律折叠；其它未登记工具不进
 * 目录、中间件保持其原样可见（不做静默隐藏）。
 */
export function directoryEntries(
  tools: readonly ToolDirectoryTool[],
  options?: { allowUnknown?: boolean },
): ToolDirectoryEntry[] {
  const entries: ToolDirectoryEntry[] = []
  const seen = new Set<string>()
  const registry = AGENT_TOOLS as Record<string, AgentToolMeta>
  for (const tool of tools) {
    const name = typeof tool?.name === 'string' ? tool.name : ''
    if (!name || seen.has(name)) continue
    seen.add(name)
    const description = typeof tool.description === 'string' ? tool.description.slice(0, DESCRIPTION_SCAN_CHARS) : ''
    const known = TOOL_DIRECTORY[name]
    if (known) {
      const meta = registry[name]
      if (!meta) throw new Error(`工具 ${name} 已在工具目录登记但未进 AGENT_TOOLS`)
      entries.push({ name, label: meta.label, when: known.when, group: known.group, description })
      continue
    }
    if (registry[name]?.lane === 'section') {
      throw new Error(`节级工具 ${name} 未在工具目录（TOOL_DIRECTORY）登记`)
    }
    if (isMcpToolName(name)) {
      entries.push({
        name,
        label: name,
        when: '外部 MCP 工具（管理员接入，仅辅助查证；需先加载）',
        group: 'mcp',
        description,
      })
      continue
    }
    if (options?.allowUnknown === false) throw new Error(`未知工具 ${name}`)
  }
  return entries
}

/** 菜单文本：默认折叠的内置写工具与外部 MCP 工具，一行一个 `name — label — when`。 */
export function toolMenuText(entries?: readonly ToolDirectoryEntry[]): string {
  const byName = entries ? new Map(entries.map((entry) => [entry.name, entry])) : null
  const builtin = Object.entries(TOOL_DIRECTORY)
    .filter(([, meta]) => meta.group === 'write')
    .map(([name, meta]) => {
      const label = (AGENT_TOOLS as Record<string, AgentToolMeta>)[name]?.label ?? name
      const when = byName?.get(name)?.when ?? meta.when
      return `- ${name} — ${label} — ${when}`
    })
  const mcp = (entries ?? [])
    .filter((entry) => entry.group === 'mcp')
    .map((entry) => `- ${entry.name} — ${entry.label} — ${entry.when}`)
  return [...builtin, ...mcp].join('\n')
}

// ---------------------------------------------------------------- 检索（中文概念 + 双字 bigram）

function terms(input: string): Set<string> {
  return new Set(
    [...input.matchAll(/(?=([\p{Script=Han}]{2}))|([a-z0-9_-]{2,})/gu)].map((match) => (match[1] ?? match[2])!),
  )
}

// 领域概念表（描述动作，不是某节课）：按 trend-suite 工具命名域编写，不照搬 Sasan。
const CONCEPTS: [RegExp, string[]][] = [
  [/教学设计|教学目标|带走的判断|讲授顺序|图示计划|课件计划|写设计/, ['write_section_design']],
  [/案例股|选股|样本股|案例标的/, ['write_case_stocks']],
  [/图示|画图|插图|关键帧|示意图|矢量图|图注|figure|svg/, ['write_figure_spec']],
  [/回放|逐根|K\s*线回放|bar-replay|replay/, ['write_replay_widget']],
  [/正文|教材|成文|写.{0,4}(?:文章|文本|课文)|draft/, ['write_section_draft']],
  [/课件|选择题|练习题|测验|互动题|widget|quiz|flashcard|checklist|calc/, ['write_widgets']],
  [/互动实验|实验|模拟器|沙箱|artifact|lab/, ['write_interactive_artifact']],
  [/删.{0,4}图|清理.{0,4}图|不要的图|孤儿图/, ['drop_figures']],
  [/检索|搜素材|找证据|素材单元|证据/, ['search_source_units']],
  [/通读|读原文|读全文|转写|原话全文/, ['read_source_unit']],
  [/术语|概念表|词汇|glossary/, ['list_concepts']],
  [/案例股清单|已选案例/, ['list_case_stocks']],
  [/已落库图示|图示清单/, ['list_figures']],
  [/已落库课件|课件清单/, ['list_widgets']],
  [/交易日|交易日期/, ['list_trading_days']],
  [/行情|案例走势|真实\s*K\s*线|bars/, ['preview_case_bars']],
  [/预演|生成器|K\s*线走势|复算/, ['preview_kline']],
]

const SEARCH_LIMIT = 5

/**
 * 目录检索：确定性打分（Sasan 同构）——精确命中工具名 / 标题 1000；领域概念表
 * 命中 50 − 4i；查询词（汉字 bigram / 字母数字词）在条目文本里出现各 +1（封顶 20）。
 * 仅读目录文本，不调用工具、不接触网络 / DB；查询长度上限 160。
 */
export function searchTools(entries: readonly ToolDirectoryEntry[], query: string): string[] {
  const q = query.trim().toLowerCase()
  if (!q || q.length > 160) return []
  const words = terms(q)
  const preferred = new Map<string, number>()
  for (const [pattern, names] of CONCEPTS) {
    if (!pattern.test(q)) continue
    names.forEach((name, index) => preferred.set(name, (preferred.get(name) ?? 0) + 50 - index * 4))
  }
  const ranked = entries
    .flatMap((entry) => {
      if (entry.name === LOAD_TOOLS_NAME) return []
      const text = `${entry.name} ${entry.label} ${entry.when} ${entry.description}`.toLowerCase()
      const exact = words.has(entry.name.toLowerCase()) || q === entry.label.toLowerCase() || q === entry.name.toLowerCase()
      const overlap = [...words].reduce((count, word) => count + (text.includes(word) ? 1 : 0), 0)
      const score = (exact ? 1000 : 0) + (preferred.get(entry.name) ?? 0) + Math.min(20, overlap)
      return score > 0 ? [{ name: entry.name, score }] : []
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'en'))
  const threshold = (ranked[0]?.score ?? 0) >= 50 ? 45 : 1
  return ranked
    .filter((item) => item.score >= threshold)
    .slice(0, SEARCH_LIMIT)
    .map((item) => item.name)
}

// ---------------------------------------------------------------- load_tools 确定性结果与校验

export type LoadToolsPayload = { ok: true; loaded: string[] }

/** 参数形状：`{query}` 或 `{tool}` 二选一。 */
export function loadToolsArgsValid(args: Record<string, unknown>): boolean {
  const keys = Object.keys(args)
  if (keys.length !== 1) return false
  const [key] = keys
  const value = key === 'query' ? args.query : key === 'tool' ? args.tool : undefined
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed) return false
  return trimmed.length <= (key === 'query' ? 160 : 128)
}

/**
 * load_tools 的确定性结果（工具实现与中间件校验共用同一函数）：
 * - `{query}` → 目录检索 top N（可为空）；
 * - `{tool}` → 仅当目录里有该工具（加载器自身除外）时加载它。
 * 参数不合法返回 null。
 */
export function loadToolsResult(
  entries: readonly ToolDirectoryEntry[],
  args: Record<string, unknown>,
): LoadToolsPayload | null {
  if (!loadToolsArgsValid(args)) return null
  if (typeof args.query === 'string') {
    return { ok: true, loaded: searchTools(entries, args.query) }
  }
  const name = (args.tool as string).trim()
  const known = entries.some((entry) => entry.name === name && entry.name !== LOAD_TOOLS_NAME)
  return { ok: true, loaded: known ? [name] : [] }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : typeof (part as { text?: unknown })?.text === 'string' ? (part as { text: string }).text : ''))
      .join('')
  }
  return ''
}

/**
 * 校验一条 load_tools 回执：ToolMessage 内容解析后必须与确定性预期规范 JSON
 * 相等（键序无关），返回可展开的工具名；伪造 / 注入 / 多回执内容一律返回 null。
 */
export function verifyLoadResult(
  entries: readonly ToolDirectoryEntry[],
  args: Record<string, unknown>,
  content: unknown,
): string[] | null {
  const expected = loadToolsResult(entries, args)
  if (!expected) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(contentText(content))
  } catch {
    return null
  }
  if (canonicalJson(parsed) !== canonicalJson(expected)) return null
  return expected.loaded
}

type ToolCallLike = { id?: unknown; name?: unknown; args?: unknown }

function parseArgs(raw: unknown): Record<string, unknown> | null {
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  return raw as Record<string, unknown>
}

/**
 * 从消息历史累计已加载工具（跨压缩 / 重启持久）：逐条配对 assistant tool_call
 * 与对应 ToolMessage（按 tool_call_id），只有恰为 load_tools 且回执校验通过的
 * 调用才把 loaded 名单计入；未通过校验的回执忽略。
 */
export function loadedToolsFromMessages(
  messages: readonly BaseMessage[],
  entries: readonly ToolDirectoryEntry[],
): Set<string> {
  const known = new Set(entries.map((entry) => entry.name))
  const pending = new Map<string, { name: string; args: unknown }>()
  const loaded = new Set<string>()
  for (const message of messages) {
    const raw = message as unknown as {
      tool_calls?: ToolCallLike[]
      tool_call_id?: unknown
      content?: unknown
      name?: unknown
    }
    if (Array.isArray(raw.tool_calls)) {
      for (const call of raw.tool_calls) {
        if (typeof call?.id === 'string' && typeof call?.name === 'string') {
          pending.set(call.id, { name: call.name, args: call.args })
        }
      }
    }
    if (typeof raw.tool_call_id !== 'string') continue
    const call = pending.get(raw.tool_call_id)
    if (!call) continue
    pending.delete(raw.tool_call_id)
    if (call.name !== LOAD_TOOLS_NAME) continue
    const args = parseArgs(call.args)
    if (!args) continue
    const verified = verifyLoadResult(entries, args, raw.content)
    if (!verified) continue
    for (const name of verified) if (known.has(name)) loaded.add(name)
  }
  return loaded
}

// ---------------------------------------------------------------- 中间件（请求级投影 + 未加载拦截）

function toolNameOf(tool: unknown): string | null {
  if (!tool || typeof tool !== 'object') return null
  const name = (tool as { name?: unknown }).name
  if (typeof name === 'string' && name) return name
  const fnName = (tool as { function?: { name?: unknown } }).function?.name
  return typeof fnName === 'string' && fnName ? fnName : null
}

/**
 * 连续硬调未加载工具的软拦截上限：前 N 次不计熔断（模型看一眼引导就能改）；
 * 之后经 reject 钩子按拒绝计数，同工具累计达 MAX_TOOL_REJECTS 即 FATAL。
 * 没有这个上限，模型在「历史里有 load_tools 调用、回执却是 CANCELED」之类的续跑
 * 对话里会无限硬调——软错误不计熔断、recursionLimit 拦不住（CI 实案：9 分钟堆爆）。
 */
export const UNLOADED_SOFT_INTERCEPTS = 2

export type ToolDirectoryHooks = {
  /** 连续拦截超过 UNLOADED_SOFT_INTERCEPTS 后的拒绝出口（SectionRunContext.reject）。 */
  reject?: (tool: string, reason: string) => string
}

/**
 * 请求级渐进披露中间件：
 * - wrapModelCall：本次请求只下发「核心工具 + 已校验加载的工具」；未加载的折叠
 *   工具从 request.tools 移除（schema 不再进上下文）。
 * - wrapToolCall：模型硬调未加载的折叠工具时返回软错误文本引导 load_tools
 *   （前 UNLOADED_SOFT_INTERCEPTS 次不计 MAX_TOOL_REJECTS 熔断，之后按拒绝计数）。
 */
export function createToolDirectoryMiddleware(entries: readonly ToolDirectoryEntry[], hooks: ToolDirectoryHooks = {}) {
  const deferred = new Set(entries.filter((entry) => entry.group !== 'core').map((entry) => entry.name))
  let consecutiveIntercepts = 0
  return createMiddleware({
    name: 'SectionToolDirectoryMiddleware',
    wrapModelCall: async (request, handler) => {
      const loaded = loadedToolsFromMessages(request.messages, entries)
      const tools = request.tools.filter((tool) => {
        const name = toolNameOf(tool)
        if (!name) return true
        if (name === LOAD_TOOLS_NAME || CORE_TOOLS.has(name)) return true
        if (!deferred.has(name)) return true
        return loaded.has(name)
      })
      return handler({ ...request, tools })
    },
    wrapToolCall: async (request, handler) => {
      const name = request.toolCall.name
      if (deferred.has(name)) {
        const messages = (request.state as { messages?: BaseMessage[] }).messages ?? []
        const loaded = loadedToolsFromMessages(messages, entries)
        if (!loaded.has(name)) {
          consecutiveIntercepts += 1
          const reason = promptText('production.tool.notLoaded', { tool: name })
          console.log(`[tool-directory] 拦截未加载工具调用：${name}（连续第 ${consecutiveIntercepts} 次）`)
          const counted = consecutiveIntercepts > UNLOADED_SOFT_INTERCEPTS ? hooks.reject?.(name, reason) : undefined
          return new ToolMessage({
            content: counted ?? reason,
            tool_call_id: request.toolCall.id ?? '',
            name,
          })
        }
      }
      consecutiveIntercepts = 0
      return handler(request)
    },
  })
}
