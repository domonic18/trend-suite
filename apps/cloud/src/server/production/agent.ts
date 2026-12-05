import 'server-only'
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres'
import { createDeepAgent } from 'deepagents'
import type { FetchLike } from '@/server/content/agents/llm'
import { getEnv } from '@/env'
import {
  SECTION_LLM_MAX_TOKENS,
  SECTION_LLM_TIMEOUT_MS,
  SECTION_WALL_CLOCK_MS,
} from './limits'
import { buildSectionTools, SectionRunContext } from './tools'
import type { SectionRow } from './repo'
import { TrendChatModel } from './channel'

/**
 * 节级 agent 执行面（arch/05 §6 节级 Agent）：一节一次 deepagents 运行，六个
 * write_* 产物工具 + 证据工具全量在场，模型自主决定顺序（系统提示词只给建议顺序
 * 与全局工艺规矩；各产物自己的 DSL/断言细则下沉到对应工具 description）。
 * thread_id = courseId/sectionId/section：崩溃与节级重试由 PG checkpointer 续跑
 * 同一段对话（模型记得写过什么、被拒过什么）；权威状态仍在 sections.run_*。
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

/**
 * 执行一节的一次 agent 运行。
 *
 * 返回 fatal：SectionRunContext 记下的 FATAL 原因（同产物三连拒）——engine 据此
 * 挂起本节。模型中途崩溃/超时抛错给 engine 走节级重试分级。
 * 外层墙钟竞速（SECTION_WALL_CLOCK_MS）：worker 只有停滞检测没有墙钟超时，
 * 单轮 20–40min 是预期，超 45min 视为卡死，abort 让 invoke 尽快返回。
 */
export async function runSectionAgent(fields: {
  section: SectionRow
  jobId: string
  ctx: SectionRunContext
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
    ...(fields.fetchImpl ? { fetchImpl: fields.fetchImpl } : {}),
  })
  const agent = createDeepAgent({
    model,
    tools: buildSectionTools(ctx),
    checkpointer: await getCheckpointer(),
    systemPrompt: sectionPrompt(section, fields.lastError),
  })
  const clock = AbortSignal.timeout(SECTION_WALL_CLOCK_MS)
  await agent.invoke(
    { messages: [{ role: 'user', content: '开始本节的制作。' }] },
    { configurable: { thread_id: `${section.course_id}/${section.section_id}/section` }, signal: clock },
  )
  return { ...(ctx.fatalReason ? { fatal: ctx.fatalReason } : {}) }
}
