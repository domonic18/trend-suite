import 'server-only'
import type { BaseMessage } from '@langchain/core/messages'
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres'
import { createDeepAgent } from 'deepagents'
import type { AgentToolEventView } from '@trend-suite/contracts'
import type { FetchLike } from '@/server/content/agents/llm'
import { getEnv } from '@/env'
import { queryOne } from '@/server/lib/db'
import { insertMessage } from '@/server/agent-chat/repo'
import {
  SECTION_LLM_MAX_TOKENS,
  SECTION_LLM_TIMEOUT_MS,
  SECTION_WALL_CLOCK_MS,
} from './limits'
import { buildSectionTools, SectionRunContext } from './tools'
import type { SectionRow } from './repo'
import { TrendChatModel } from './channel'
import type { SectionLiveHub, SectionLiveSink } from './live-hub'

/**
 * 节级 agent 执行面（arch/05 §6 节级 Agent）：一节一次 deepagents 运行，六个
 * write_* 产物工具 + 证据工具全量在场，模型自主决定顺序（系统提示词只给建议顺序
 * 与全局工艺规矩；各产物自己的 DSL/断言细则下沉到对应工具 description）。
 * thread_id = courseId/sectionId/section：崩溃与节级重试由 PG checkpointer 续跑
 * 同一段对话（模型记得写过什么、被拒过什么）；权威状态仍在 sections.run_*。
 *
 * 过程可见（arch/08 §6）：模型流式跑（streamEvents v2），正文/思考/工具行实时喂
 * 课程级 live hub（生产写独立行键，与方案期对话合并同屏）；每个模型迭代收口时落
 * 一条 assistant 消息（带 sectionTitle，前端渲染节徽标）——教师在对话流里看到
 * 主流 Agent 形态：思考折叠、工具行、逐段正文。
 */

// ---------------------------------------------------------------- PG checkpointer（进程内单例）

let saverPromise: Promise<PostgresSaver> | null = null

export function getCheckpointer(): Promise<PostgresSaver> {
  if (!saverPromise) {
    saverPromise = (async () => {
      const saver = PostgresSaver.fromConnString(getEnv().DATABASE_URL)
      await saver.setup()
      return saver
    })()
  }
  return saverPromise
}

// ---------------------------------------------------------------- 系统提示词（单提示词承载全局规矩）

/**
 * 节系统提示词：节上下文 + 建议工作顺序 + 全局规矩。
 * 产物各自的字段级工艺（DSL 容器块形状、课件断言、图示三路）在 write_* 工具的
 * description 与 schema 里——模型调用哪个工具时才需要哪些细节，放在工具上最贴身。
 */
export function sectionPrompt(section: SectionRow, lastError?: string): string {
  const head = `节上下文：course_id=${section.course_id}，section_id=${section.section_id}，标题「${section.title}」，序号 ${section.sort_order}。`
  return [
    '你是课程生产的节级制作 Agent：本次运行要完成本节全部产物并通过评审。',
    head,
    '',
    '建议工作顺序（查证后可自行微调，但评审必须最后）：',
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
          '注意：上一轮运行未完成。失败原因如下——先针对性修正再继续；已落库的产物不丢，覆盖写即可。',
          `失败原因：${lastError}`,
        ]
      : []),
    '',
    '全部产物落库且 submit_review 返回 ok 后，用一句话总结本节产出并结束。',
  ].join('\n')
}

// ---------------------------------------------------------------- 节 agent

function textOf(message: BaseMessage): string {
  const content: unknown = message.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : ((part as { text?: string }).text ?? '')))
      .join('')
  }
  return ''
}

/** 模型思考过程（通道解析的 reasoning_content 块）；无则 null。 */
function reasoningOf(message: BaseMessage): string | null {
  const reasoning = (message as { additional_kwargs?: Record<string, unknown> }).additional_kwargs?.[
    'reasoning_content'
  ]
  return typeof reasoning === 'string' && reasoning.trim().length > 0 ? reasoning : null
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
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
    default: {
      const raw = JSON.stringify(args ?? {})
      if (raw === '{}') return ''
      return clip(raw, 40)
    }
  }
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

/** 单个模型迭代的累积缓冲：一条回复的正文/思考与其后的工具行，收口落一条 assistant 消息。 */
type IterationBuffer = {
  text: string
  thinking: string
  tools: AgentToolEventView[]
  /** 工具 run_id → 在 tools 里的下标（结束事件按 run_id 配对）。 */
  toolIndex: Map<string, number>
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
  /** 课程线程 id（逐迭代 assistant 消息与 live 行的锚；无线程则只在 live 缺席）。 */
  threadId?: string | null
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
  const agent = createDeepAgent({
    model,
    tools: buildSectionTools(ctx),
    checkpointer: await getCheckpointer(),
    systemPrompt: sectionPrompt(section, fields.lastError),
  })
  const clock = AbortSignal.timeout(SECTION_WALL_CLOCK_MS)
  const config = {
    configurable: { thread_id: `${section.course_id}/${section.section_id}/section` },
    signal: clock,
  }
  const sink: SectionLiveSink | null = fields.hub
    ? fields.hub.sink(section.section_id, section.title)
    : null
  const threadId = fields.threadId ?? null

  const usedRuns = new Set<string>()
  const flushIteration = async (buffer: IterationBuffer): Promise<void> => {
    // 没跑完的工具行（中断时刻在途）不落库——只有结果行才值得留痕。
    const tools = buffer.tools.filter((tool) => tool.status !== 'running')
    const hasContent =
      buffer.text.length > 0 || buffer.thinking.length > 0 || tools.length > 0
    if (!hasContent) return
    if (!threadId) return
    const aiRunId = await takeSectionAiRunId(section.id, usedRuns).catch(() => null)
    if (aiRunId) usedRuns.add(aiRunId)
    await insertMessage(
      threadId,
      'assistant',
      {
        text: buffer.text,
        ...(buffer.thinking.length > 0 ? { thinking: buffer.thinking } : {}),
        tools,
        sectionTitle: section.title,
      },
      aiRunId,
    )
  }

  let buffer: IterationBuffer = {
    text: '',
    thinking: '',
    tools: [],
    toolIndex: new Map(),
  }
  const toolStart = new Map<string, number>()
  try {
    for await (const ev of agent.streamEvents(
      { messages: [{ role: 'user', content: '开始本节的制作。' }] },
      { version: 'v2', ...config },
    )) {
      if (ev.event === 'on_chat_model_start') {
        // 迭代边界：上一轮的正文/工具收口落库，开新缓冲。
        await flushIteration(buffer)
        buffer = { text: '', thinking: '', tools: [], toolIndex: new Map() }
      } else if (ev.event === 'on_chat_model_stream') {
        const chunk = (ev.data as { chunk?: BaseMessage } | undefined)?.chunk
        if (chunk) {
          const text = textOf(chunk)
          const thinking = reasoningOf(chunk) ?? ''
          if (text.length > 0) {
            buffer.text += text
            sink?.addText(text)
          }
          if (thinking.length > 0) {
            buffer.thinking += thinking
            sink?.addThinking(thinking)
          }
        }
        await fields.hub?.tick()
      } else if (ev.event === 'on_tool_start') {
        const runId = ev.run_id ?? ''
        const name = ev.name ?? '工具'
        const toolInput = (ev.data as { input?: Record<string, unknown> } | undefined)?.input
        const argsSummary = argsSummaryOf(name, toolInput)
        toolStart.set(runId, Date.now())
        buffer.toolIndex.set(runId, buffer.tools.length)
        buffer.tools.push({ name, argsSummary, latencyMs: null, status: 'running' })
        sink?.startTool(runId, name, argsSummary)
        await fields.hub?.tick()
      } else if (ev.event === 'on_tool_end') {
        const runId = ev.run_id ?? ''
        const startedAt = toolStart.get(runId)
        if (startedAt === undefined) continue
        toolStart.delete(runId)
        const output = (ev.data as { output?: unknown } | undefined)?.output
        const failed =
          output instanceof Error || (typeof output === 'string' && /^(Error|ERROR:)/.test(output))
        const latencyMs = Date.now() - startedAt
        const index = buffer.toolIndex.get(runId)
        if (index !== undefined) {
          buffer.tools[index] = { ...buffer.tools[index]!, latencyMs, status: failed ? 'err' : 'ok' }
          buffer.toolIndex.delete(runId)
        }
        sink?.endTool(runId, failed ? 'err' : 'ok', latencyMs)
        await fields.hub?.tick()
      }
    }
    await flushIteration(buffer)
  } catch (err) {
    // 中断/出错也要让教师看到走到哪一步：已产出部分尽力落库，失败不掩盖原错误。
    await flushIteration(buffer).catch(() => undefined)
    throw err
  }
  return { ...(ctx.fatalReason ? { fatal: ctx.fatalReason } : {}) }
}
