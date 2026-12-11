import 'server-only'
import { createDeepAgent } from 'deepagents'
import { SECTION_TOOL_LABELS, agentLimits, humanizeSectionFailure, type AgentToolOp } from '@trend-suite/contracts'
import type { FetchLike } from '@/server/content/agents/llm'
import { queryOne } from '@/server/lib/db'
import { getCheckpointer, sectionCheckpointerKey } from '@/server/agent-chat/checkpoint'
import { TrendChatModel } from '@/server/models/channel'
import { clip, consumeAgentStream, createIterationFlusher } from '@/server/agent-chat/runtime'
import {
  SECTION_LLM_MAX_TOKENS,
  SECTION_LLM_TIMEOUT_MS,
  SECTION_WALL_CLOCK_MS,
} from './limits'
import { buildSectionTools, SectionRunContext } from './tools'
import type { SectionRow } from './repo'
import type { SectionLiveHub, SectionLiveSink } from './live-hub'

/**
 * 节级 agent 执行面（arch/05 §6 节级 Agent）：一节一次 deepagents 运行，todo_write
 * 自拟待办清单 + 六个 write_* 产物工具 + 证据工具全量在场，模型自主决定顺序
 * （系统提示词只给推导要求与工序参考；各产物自己的 DSL/断言细则下沉到对应工具
 * description）。
 * thread_id = courseId/sectionId/section：崩溃与节级重试由 PG checkpointer 续跑
 * 同一段对话（模型记得写过什么、被拒过什么）；权威状态仍在 sections.run_*。
 *
 * 过程可见（arch/08 §4.2）：模型流式跑（streamEvents v2），思考分片 / 工具起止 /
 * 正文分片实时喂课程级 live hub（生产写独立行键，与方案期对话合并同屏）；每个
 * 模型迭代收口落 thinking / tool_call / assistant_message 事件（带 sectionTitle 与
 * runId，前端按 run 折叠成节工作块）——教师在对话流里看到主流 Agent 形态。
 */

// ---------------------------------------------------------------- 系统提示词（单提示词承载全局规矩）

/**
 * 节系统提示词：节上下文 + 待办清单推导 + 工序参考 + 全局规矩。
 * 产物各自的字段级工艺（DSL 容器块形状、课件断言、图示三路）在 write_* 工具的
 * description 与 schema 里——模型调用哪个工具时才需要哪些细节，放在工具上最贴身。
 */
export function sectionPrompt(section: SectionRow, lastError?: string): string {
  const head = `节上下文：course_id=${section.course_id}，section_id=${section.section_id}，标题「${section.title}」，序号 ${section.sort_order}。`
  return [
    '你是课程生产的节级制作 Agent：本次运行要完成本节全部产物并通过评审。',
    head,
    '',
    '先制定待办清单：动手前第一个动作调用 todo_write，把完成本节要做的事写成待办——清单由你根据本节主题与素材情况自行推导，不是固定模板（行情源不可用就不列回放相关工序；需要补证据就列查证项）。正在做的那条标 doing；每做完一件记得推进清单；全部做完后再调用一次 todo_write 把全部标 done。',
    '',
    '工序参考（通常顺序如下，可按本节情况微调，但评审必须最后）：',
    '1. write_case_stocks 案例股——先落库，行情同步读回是服务端自动做的，之后行情类证据工具才可用；',
    '2. write_figure_spec 教学图示——动笔前先 search_source_units 查证据单元；',
    '3. write_replay_widget 逐根回放课件——先 list_case_stocks / list_trading_days；行情源不可用会返回 SKIPPED，此时正文不要写 :::replay；',
    '4. write_section_draft 教材正文——:::figure / :::replay 只能引用已落库的 id；',
    '5. write_widgets 其余互动课件——术语出自 list_concepts；',
    '6. submit_review 评审——最后一个动作，pass 时服务端会硬校验产物齐备。',
    '',
    '全局规矩：',
    '- 动笔前先用只读证据工具查证（search_source_units / list_concepts / list_case_stocks / list_figures / list_trading_days）：id、code、日期一律来自工具返回，绝不编造。',
    '- 每个写入工具的参数结构以工具 schema 为准：照 schema 填字段与取值域，不自造字段、不把数组写成对象、数字不写成字符串。',
    '- 每个动作前先用一两句话说明你要做什么、为什么（教师在对话流里看得见你的说明）。',
    '- 收到 REJECTED：读拒绝原因，修正后重新调用同一工具写入完整产物；同一产物连续 3 次被拒会收到 FATAL。',
    '- 收到 FATAL：停止尝试，不要再调用任何工具，直接结束本轮工作。',
    '- 收到 CANCELED：已收到停止请求——不要再调用任何工具，直接结束。',
    '- 收到 SKIPPED：按说明降级处理（不算失败），继续做其余产物。',
    ...(lastError
      ? [
          '',
          '注意：上一轮运行未完成。失败原因如下——先针对性修正再继续；已落库的产物不丢不重做（先用只读工具查已落库产物，完成的工序在待办清单里直接标 done）。',
          `失败原因：${lastError}`,
        ]
      : []),
    '',
    '全部产物落库且 submit_review 返回 ok 后，用一句话总结本节产出并结束。',
  ].join('\n')
}

// ---------------------------------------------------------------- 教师口径映射

/** 活动行的操作类别：产物写入 / 检索 / 读取 / 动作（todo_write 与对话车道同为 write）。 */
const SECTION_TOOL_OPS: Record<string, AgentToolOp> = {
  todo_write: 'write',
  write_case_stocks: 'write',
  write_figure_spec: 'write',
  write_replay_widget: 'write',
  write_section_draft: 'write',
  write_widgets: 'write',
  submit_review: 'action',
  search_source_units: 'search',
  list_concepts: 'read',
  list_case_stocks: 'read',
  list_figures: 'read',
  list_widgets: 'read',
  list_trading_days: 'read',
}

/** 工具行的教师口径工序名：契约标签表优先，未登记退工具名。 */
function labelOf(name: string): string {
  return SECTION_TOOL_LABELS[name] ?? clip(name, agentLimits.toolLabel)
}

function opOf(name: string): AgentToolOp {
  return SECTION_TOOL_OPS[name] ?? 'action'
}

function productOf(args: Record<string, unknown>): Record<string, unknown> {
  const product = args.product
  return product && typeof product === 'object' && product !== null
    ? (product as Record<string, unknown>)
    : {}
}

/** 工具行的紧凑参数摘要（教师视角：数量/字数/结论，不甩原始 JSON）。 */
function argsSummaryOf(name: string, args: Record<string, unknown> | undefined): string {
  const product = productOf(args ?? {})
  switch (name) {
    case 'todo_write': {
      // 待办清单的 args 不带 product 包装。
      const items = (args ?? {}).items
      return Array.isArray(items) ? `${items.length} 项` : ''
    }
    case 'write_case_stocks':
      return Array.isArray(product.stocks) ? `${product.stocks.length} 只` : ''
    case 'write_figure_spec':
      return Array.isArray(product.figures) ? `${product.figures.length} 张` : ''
    case 'write_replay_widget':
    case 'write_widgets':
      return Array.isArray(product.widgets) ? `${product.widgets.length} 份` : ''
    case 'write_section_draft': {
      const markdown = product.markdown
      return typeof markdown === 'string' ? `${markdown.length} 字` : ''
    }
    case 'submit_review':
      return product.verdict === 'pass' ? '通过' : product.verdict === 'needs_work' ? '需返工' : ''
    case 'search_source_units':
      return typeof product.query === 'string' && product.query ? `「${clip(product.query, 26)}」` : ''
    default: {
      const raw = JSON.stringify(args ?? {})
      if (raw === '{}') return ''
      return clip(raw, 40)
    }
  }
}

/**
 * 工具结果的教师视角收口：ok 与摘要一次算清（落事件与 live 行共用）。
 * REJECTED/FATAL 的内部码经 humanizeSectionFailure 归一——给模型的精确原因留在
 * 工具返回里，教师只看人话。
 */
function toolOutcomeOf(output: unknown): { ok: boolean; summary: string | null } {
  if (output instanceof Error) return { ok: false, summary: clip(humanizeSectionFailure(output.message), 120) }
  if (typeof output !== 'string') return { ok: true, summary: null }
  const trimmed = output.trim()
  if (/^(REJECTED|FATAL):/.test(trimmed)) {
    return { ok: false, summary: clip(humanizeSectionFailure(trimmed), 120) }
  }
  if (/^CANCELED:/.test(trimmed)) return { ok: true, summary: '收到停止请求，本步未执行' }
  // 证据工具返回原始 JSON——数据体现在 Agent 的叙述里，不甩给教师。
  if (/^[\[{]/.test(trimmed)) return { ok: true, summary: null }
  return { ok: true, summary: trimmed.length > 0 ? clip(trimmed, 120) : null }
}

/**
 * 迭代消息挂账（FIFO 消费制）：节内模型调用严格按序，flush 顺序与之一致，
 * 取本节最早未消费的 ai_run 即当前迭代——不比墙钟（JS 毫秒与 PG 微秒有偏斜，
 * `created_at >= since` 在并行节交错时会漏配）。
 */
async function takeSectionAiRunId(sectionId: string, used: Set<string>): Promise<string | null> {
  const row = await queryOne<{ id: string }>(
    `SELECT id FROM ai_runs
     WHERE ref_type = 'production_section' AND ref_id = $1 AND NOT (id = ANY($2::text[]))
     ORDER BY created_at ASC
     LIMIT 1`,
    [sectionId, [...used]],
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
  const agent = createDeepAgent({
    model,
    tools: buildSectionTools(ctx, threadId && runId ? { threadId, runId } : null),
    checkpointer: await getCheckpointer(),
    systemPrompt: sectionPrompt(section, fields.lastError),
  })
  const clock = AbortSignal.timeout(SECTION_WALL_CLOCK_MS)
  const config = {
    configurable: { thread_id: sectionCheckpointerKey(section.course_id, section.section_id) },
    signal: clock,
  }
  const sink: SectionLiveSink | null = fields.hub ? fields.hub.sink(section.section_id, section.title) : null
  const flushIteration = createIterationFlusher({
    threadId,
    runId,
    sectionTitle: section.title,
    takeAiRunId: (used) => takeSectionAiRunId(section.id, used),
    labelOf,
    opOf,
  })
  await consumeAgentStream({
    agent,
    input: { messages: [{ role: 'user', content: '开始本节的制作。' }] },
    config,
    flush: flushIteration,
    live: sink ? { ...sink, tick: () => fields.hub?.tick() ?? Promise.resolve() } : null,
    argsSummaryOf,
    toolResultOf: toolOutcomeOf,
    labelOf,
    opOf,
  })
  return { ...(ctx.fatalReason ? { fatal: ctx.fatalReason } : {}) }
}
