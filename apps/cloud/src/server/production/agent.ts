import 'server-only'
import { createPatchToolCallsMiddleware } from 'deepagents'
import { createAgent } from 'langchain'
import { teacherToolOutcomeOf } from '@trend-suite/contracts'
import type { FetchLike } from '@/server/llm/gateway'
import { queryOne } from '@/server/lib/db'
import { getCheckpointer, sectionAttemptKey, sectionCheckpointerKey } from '@/server/agent-runtime/checkpoint'
import { createRepeatGuardMiddleware } from '@/server/agent-runtime/repeat-guard'
import { TrendChatModel } from '@/server/models/channel'
import { clip, consumeAgentStream, createIterationFlusher } from '@/server/agent-runtime/runtime'
import { opOf, sectionLabelOf as labelOf } from '@/server/agent-runtime/tool-meta'
import { traceWriterFor } from '@/server/observability/trace'
import { redactText, redactValue } from '@/server/observability/mask'
import { loadMcpToolsFor } from '@/server/mcp/mount'
import { promptText } from '@/server/prompts/catalog'
import { skillMenuText } from '@/server/skills/registry'
import {
  SECTION_AI_RUN_LOOKBACK_MS,
  SECTION_LLM_MAX_TOKENS,
  SECTION_LLM_TIMEOUT_MS,
  SECTION_RECURSION_LIMIT,
  SECTION_WALL_CLOCK_MS,
} from './limits'
import { buildSectionTools, SectionRunContext } from './tools'
import {
  createToolDirectoryMiddleware,
  directoryEntries,
  toolMenuText,
} from './tool-directory'
import { createSectionContextMiddleware } from './context-window'
import { renderBrief, sectionBriefOf } from './brief'
import { resyncKickoffOf, retryKindOf } from './resync'
import type { SectionRow } from './repo'
import type { SectionLiveHub, SectionLiveSink } from './live-hub'

/**
 * 节级 agent 执行面（arch/05 §6 节级 Agent）：一节一次 langchain createAgent 运行，
 * 八个 write_* 产物工具 + 证据工具全量在场，模型自主决定顺序（系统提示词只给工序
 * 参考与节简报；各产物自己的 DSL/断言细则下沉到对应工具 description；课程级总执行计划由
 * 引擎维护）。
 * 不经 deepagents 的 createDeepAgent：它会恒定注入空文件系统 8 工具、通用子 Agent
 * 与「先读文件」提示词（生产取证 2026-12-13：模型写不对就去空文件系统里找 schema，
 * 一轮 429 次废调用）——对节级生产全是负资产。只保留 deepagents 的悬空 tool_call
 * 修补中间件：崩溃/停止后续跑旧 checkpoint 时，上一轮没等到结果的 tool_call 会被
 * 补上占位结果，不卡死模型轮。
 * thread_id = courseId/sectionId/section：崩溃与模型行为类重试由 PG checkpointer 续跑
 * 同一段对话（模型记得写过什么、被拒过什么）；LLM 侧失败的重试换新对话
 * （`:a<attempt>` 键 + 对账清单 kickoff，见 resync.ts）。权威状态仍在 sections.run_*。
 *
 * 过程可见（arch/08 §4.2）：模型流式跑（streamEvents v2），思考分片 / 工具起止 /
 * 正文分片实时喂课程级 live hub（生产写独立行键，与方案期对话合并同屏）；每个
 * 模型迭代收口落 thinking / tool_call / assistant_message 事件（带 sectionTitle 与
 * runId，前端按 run 折叠成节工作块）——教师在对话流里看到主流 Agent 形态。
 */

// ---------------------------------------------------------------- 系统提示词（单提示词承载全局规矩）

/**
 * 节系统提示词：节上下文 + 工序参考 + 简报 + 工具菜单 + 技能菜单 + 思考纪律置尾。
 * 提示词文本在 server/prompts/production.yaml（section.*），这里只做节上下文插值与
 * lastError / 简报 / 工具菜单 / 技能菜单 / 外部 MCP 条件拼装。三块工艺标准（教材
 * 文风 / 图示选用 / 互动课件）是技能包（server/skills），不常驻——菜单列出 id 与
 * 适用时机，模型写对应产物前用 read_skill 读正文。产物各自的字段级工艺（DSL 容器
 * 块形状、课件断言、图示四路参数）在 write_* 工具的 description 与 schema 里——
 * 模型调用哪个工具时才需要哪些细节，放在工具上最贴身。
 */
export function sectionPrompt(
  section: SectionRow,
  lastError?: string,
  mcpToolList?: string,
  brief?: string,
  toolMenu: string = toolMenuText(),
  skillMenu: string = skillMenuText(),
): string {
  const extraMcp = mcpToolList?.trim()
  return [
    promptText('production.section.rules', {
      courseId: section.course_id,
      sectionId: section.section_id,
      title: section.title,
      sortOrder: section.sort_order,
    }),
    ...(brief?.trim() ? ['', brief] : []),
    ...(toolMenu.trim() ? ['', promptText('production.section.toolMenu', { toolMenu })] : []),
    ...(skillMenu.trim() ? ['', promptText('production.section.skillMenu', { skillMenu })] : []),
    ...(lastError ? ['', promptText('production.section.errorNote', { reason: lastError })] : []),
    ...(extraMcp ? ['', promptText('production.section.mcpGuidance', { mcpToolList: extraMcp })] : []),
    '',
    promptText('production.section.closing'),
    '',
    promptText('production.section.discipline'),
  ].join('\n')
}

// ---------------------------------------------------------------- 教师口径映射

function productOf(args: Record<string, unknown>): Record<string, unknown> {
  const product = args.product
  return product && typeof product === 'object' && product !== null
    ? (product as Record<string, unknown>)
    : {}
}

function arrayLengthOf(value: unknown): number | null {
  if (Array.isArray(value)) return value.length
  if (value && typeof value === 'object' && Array.isArray((value as { item?: unknown }).item)) {
    return (value as { item: unknown[] }).item.length
  }
  return null
}

/** 工具行的紧凑参数摘要（教师视角：数量/字数/结论，不甩原始 JSON）。 */
function argsSummaryOf(name: string, args: Record<string, unknown> | undefined): string {
  const product = productOf(args ?? {})
  switch (name) {
    case 'write_section_design': {
      const n = arrayLengthOf(product.objectives)
      return n !== null ? `${n} 条目标` : ''
    }
    case 'write_case_stocks': {
      const n = arrayLengthOf(product.stocks)
      return n !== null ? `${n} 只` : ''
    }
    case 'write_figure_spec': {
      const n = arrayLengthOf(product.figures)
      return n !== null ? `${n} 张` : ''
    }
    case 'write_replay_widget':
    case 'write_widgets': {
      const n = arrayLengthOf(product.widgets)
      return n !== null ? `${n} 份` : ''
    }
    case 'write_interactive_artifact': {
      const n = arrayLengthOf(product.artifacts)
      return n !== null ? `${n} 个` : ''
    }
    case 'write_section_draft': {
      const markdown = product.markdown
      return typeof markdown === 'string' ? `${markdown.length} 字` : ''
    }
    case 'submit_review':
      return product.verdict === 'pass' ? '通过' : product.verdict === 'needs_work' ? '需返工' : ''
    case 'search_source_units':
      return typeof product.query === 'string' && product.query ? `「${clip(product.query, 26)}」` : ''
    case 'read_source_unit':
      return typeof product.unitId === 'string' && product.unitId ? clip(product.unitId, 26) : ''
    default: {
      // 外部 MCP 工具走默认分支：入参可能带凭据，摘录前先脱敏。
      const raw = JSON.stringify(redactValue(args ?? {}) ?? {})
      if (raw === '{}') return ''
      return clip(raw, 40)
    }
  }
}

/**
 * 工具结果的教师视角收口（ok 与摘要一次算清，落事件与 live 行共用）：入参是
 * 工具返回串或抛出的 Error（ToolMessage 已在 runtime 拆开）。口径在 contracts 的
 * teacherToolOutcomeOf——REJECTED / FATAL 只回短语（给模型的精确原因留在
 * agent_tool_traces），SKIPPED 归人话，软评审与成功串剥内部记号；这里只加脱敏与截断。
 */
function toolOutcomeOf(output: unknown): { ok: boolean; summary: string | null } {
  const outcome = teacherToolOutcomeOf(output)
  return {
    ok: outcome.ok,
    summary: outcome.summary === null ? null : redactText(clip(outcome.summary, 120)),
  }
}

/**
 * 迭代消息挂账（FIFO 消费制）：节内模型调用严格按序，flush 顺序与之一致，
 * 取本轮起点之后最早未消费的 ai_run 即当前迭代——不按墙钟对账（JS 毫秒与 PG
 * 微秒有偏斜）；created_at 下界只挡历史轮次留下的孤儿行（崩溃轮的隐形调用不挂
 * 在任何事件上，不挡就会被新一轮冒领），留足回看余量。
 * 只认节 Agent 自己的调用（task_key = content.section_agent）：互动实验创意槽位
 * （content.courseware_creative）挂在同一 ref 上，但不是模型迭代，不参与对账。
 */
async function takeSectionAiRunId(
  sectionId: string,
  used: Set<string>,
  since: Date,
): Promise<string | null> {
  const row = await queryOne<{ id: string }>(
    `SELECT id FROM ai_runs
     WHERE ref_type = 'production_section' AND ref_id = $1 AND task_key = 'content.section_agent'
       AND NOT (id = ANY($2::text[])) AND created_at >= $3
     ORDER BY created_at ASC
     LIMIT 1`,
    [sectionId, [...used], since],
  )
  return row?.id ?? null
}

/**
 * 执行一节的一次 agent 运行。
 *
 * 返回 fatal：SectionRunContext 记下的 FATAL 原因（同产物三连拒）——engine 据此
 * 挂起本节。模型中途崩溃/超时抛错给 engine 走节级重试分级。
 * 外层墙钟竞速（SECTION_WALL_CLOCK_MS）：worker 只有停滞检测没有墙钟超时，
 * 单轮 20–40min 是预期，超 45min 视为卡死，abort 让流尽快断（已产出部分先落库再抛）。
 */
export async function runSectionAgent(fields: {
  section: SectionRow
  jobId: string
  ctx: SectionRunContext
  /** 本次尝试序号（startSectionRun 的累计计数）：LLM 侧失败的重试按它另起对话。 */
  attempt: number
  /** 课程线程 id（事件与 live 行的锚；无线程则过程可见缺席，生产不受影响）。 */
  threadId?: string | null
  /** 本节的轮次 id（executeSection 开轮时生成；事件按它折叠成节工作块）。 */
  runId?: string | null
  /** 课程级 live hub（并行节共用；runner 建好并 bind 后传入）。 */
  hub?: SectionLiveHub
  /** 上一轮失败原因（重试时喂回提示词）；首轮/手动重试后为空。 */
  lastError?: string
  /** 测试注入：透传给通道替换 fetch。 */
  fetchImpl?: FetchLike
}): Promise<{ fatal?: string }> {
  const { section, ctx } = fields
  const model = new TrendChatModel({
    task: 'content.section_agent',
    purpose: 'llm',
    refType: 'production_section',
    refId: section.id,
    maxTokens: SECTION_LLM_MAX_TOKENS,
    timeoutMs: SECTION_LLM_TIMEOUT_MS,
    streaming: true,
    ...(fields.fetchImpl ? { fetchImpl: fields.fetchImpl } : {}),
  })
  const threadId = fields.threadId ?? null
  const runId = fields.runId ?? null
  const since = new Date(Date.now() - SECTION_AI_RUN_LOOKBACK_MS)
  const mcp = await loadMcpToolsFor('section')
  // 简报缺席不是失败（方案前建的课 / 批准后 add_chapter 的节）：装配出错照常进生产。
  const brief = renderBrief(await sectionBriefOf(section.course_id, section).catch((err: unknown) => {
    console.log(`[production] 节 ${section.course_id}/${section.section_id} 简报装配失败：${err instanceof Error ? err.message : String(err)}`)
    return null
  }))
  // 重试的对话处置（resync.retryKindOf）：模型行为类失败续跑旧对话；LLM 侧失败按
  // 尝试序号另起一段。重试的首条用户消息换成对账清单（已落库产物不重做）——续跑也带，
  // 对话很长时它是最可靠的进度锚。
  const threadKey =
    retryKindOf(fields.lastError) === 'fresh'
      ? sectionAttemptKey(section.course_id, section.section_id, fields.attempt)
      : sectionCheckpointerKey(section.course_id, section.section_id)
  const kickoff = fields.lastError
    ? await resyncKickoffOf(section.course_id, section.section_id)
    : promptText('production.kickoff')
  const sectionTools = buildSectionTools(ctx, { externalTools: mcp.tools })
  // 渐进披露目录：内置工具 + 外部 MCP 工具统一登记（折叠写工具与 MCP 需 load_tools 加载）。
  const toolEntries = directoryEntries([...sectionTools, ...mcp.tools])
  const agent = createAgent({
    model,
    tools: [...sectionTools, ...mcp.tools],
    checkpointer: await getCheckpointer(),
    systemPrompt: sectionPrompt(section, fields.lastError, mcp.toolListText, brief, toolMenuText(toolEntries)),
    // 连续硬调未加载工具超过软拦截上限后走拒绝计数（同工具累计即 FATAL），不让模型烧到墙钟；
    // 读 / 检索工具同参重调达阈值后不再执行（软错误不计熔断），拦死循环。
    middleware: [
      createPatchToolCallsMiddleware(),
      createToolDirectoryMiddleware(toolEntries, {
        reject: (tool, reason) => ctx.reject(tool, reason, ['tool_not_loaded']),
      }),
      createRepeatGuardMiddleware({
        message: (tool, count) => promptText('production.tool.repeatGuard', { tool, count: String(count) }),
      }),
      createSectionContextMiddleware(),
    ],
  })
  const clock = AbortSignal.timeout(SECTION_WALL_CLOCK_MS)
  const config = {
    configurable: { thread_id: threadKey },
    signal: clock,
    recursionLimit: SECTION_RECURSION_LIMIT,
  }
  const sink: SectionLiveSink | null = fields.hub ? fields.hub.sink(section.section_id, section.title) : null
  const flushIteration = createIterationFlusher({
    threadId,
    runId,
    sectionTitle: section.title,
    takeAiRunId: (used) => takeSectionAiRunId(section.id, used, since),
    ...(threadId && runId
      ? { recordTrace: traceWriterFor({ threadId, runId, courseId: section.course_id, lane: 'section' }) }
      : {}),
    labelOf,
    opOf,
  })
  await consumeAgentStream({
    agent,
    input: { messages: [{ role: 'user', content: kickoff }] },
    config,
    flush: flushIteration,
    live: sink ? { ...sink, tick: () => fields.hub?.tick() ?? Promise.resolve() } : null,
    argsSummaryOf,
    toolResultOf: toolOutcomeOf,
    labelOf,
    opOf,
  })
  if (ctx.coercedCount > 0) {
    console.log(
      `[production] 节 ${section.course_id}/${section.section_id} 传输归一化 ${ctx.coercedCount} 次（${ctx.coercedSummary()}）`,
    )
  }
  return { ...(ctx.fatalReason ? { fatal: ctx.fatalReason } : {}) }
}
