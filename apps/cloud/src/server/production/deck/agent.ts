import 'server-only'
import { createPatchToolCallsMiddleware } from 'deepagents'
import { createAgent } from 'langchain'
import { teacherToolOutcomeOf } from '@trend-suite/contracts'
import type { FetchLike } from '@/server/llm/gateway'
import { queryOne } from '@/server/lib/db'
import { deckAttemptKey, deckCheckpointerKey, getCheckpointer } from '@/server/agent-runtime/checkpoint'
import { createRepeatGuardMiddleware } from '@/server/agent-runtime/repeat-guard'
import { TrendChatModel } from '@/server/models/channel'
import { clip, consumeAgentStream, createIterationFlusher } from '@/server/agent-runtime/runtime'
import { opOf, sectionLabelOf as labelOf } from '@/server/agent-runtime/tool-meta'
import { traceWriterFor } from '@/server/observability/trace'
import { redactText, redactValue } from '@/server/observability/mask'
import { promptText } from '@/server/prompts/catalog'
import { getSkillRegistry, skillMenuText } from '@/server/skills/registry'
import { findSectionDeck, deckMetaOf } from '@/server/content/deck/repo'
import * as quotesRepo from '@/server/content/quotes/repo'
import { DECK_LLM_MAX_TOKENS, DECK_LLM_TIMEOUT_MS, DECK_RECURSION_LIMIT, DECK_WALL_CLOCK_MS, SECTION_AI_RUN_LOOKBACK_MS } from '../limits'
import { renderBrief, sectionBriefOf } from '../brief'
import { retryKindOf } from '../resync'
import type { SectionRow } from '../repo'
import type { SectionRunContext } from '../tools'
import type { SectionLiveHub, SectionLiveSink } from '../live-hub'
import { createDeckImageMiddleware } from './images'
import { DeckRunState } from './state'
import { buildDeckTools } from './tools'

/**
 * 页版车道的节级 Agent（arch/05 §6.2）：一节一次 agent 运行，作者直接写一叠页、
 * 亲眼看过渲染结果才交稿。与文章版车道（production/agent.ts）的差异是刻意的：
 * - 没有渐进披露目录与上下文压缩——工具只有十几个，全量下发；截图由图片中间件
 *   按需展开（字节留在进程内，不进 checkpoint）。
 * - 提示词只有角色、四条红线与技能菜单；怎么教、怎么排由作者判断，手艺在技能包里。
 * - 对话键独立（deckCheckpointerKey）：换格式重产不接另一条车道的旧对话。
 * 失败分级、工具熔断、过程可见（live hub / 迭代事件）与文章版完全同源。
 */

/** 页版车道的技能菜单：七个作者技能 + 套件说明，文章版的三个工艺技能不列。 */
export const DECK_SKILL_IDS = [
  'lesson-design',
  'page-craft',
  'chart-storytelling',
  'interaction-design',
  'visual-review',
  'grounding',
  'writing-style',
  'lesson-kit',
] as const

export function deckPrompt(
  section: SectionRow,
  options: { lastError?: string | undefined; brief?: string | undefined; skillMenu?: string | undefined } = {},
): string {
  // 页版车道只列作者技能：文章版的三个工艺技能（DSL 正文 / 图示 / 声明式课件）不在这个车道用。
  const skillMenu =
    options.skillMenu ??
    skillMenuText(getSkillRegistry().list().filter((skill) => (DECK_SKILL_IDS as readonly string[]).includes(skill.id)))
  return [
    promptText('production.deck.rules', {
      courseId: section.course_id,
      sectionId: section.section_id,
      title: section.title,
    }),
    ...(options.brief?.trim() ? ['', options.brief] : []),
    ...(skillMenu.trim() ? ['', promptText('production.deck.skillMenu', { skillMenu })] : []),
    ...(options.lastError ? ['', promptText('production.section.errorNote', { reason: options.lastError })] : []),
    '',
    promptText('production.deck.closing'),
    '',
    promptText('production.deck.discipline'),
  ].join('\n')
}

/** 崩溃 / 重试续跑时从库里重建运行态：片段、版本号、教学目标与带走的判断都以库为准。 */
export async function deckStateOf(section: SectionRow): Promise<DeckRunState> {
  const row = await findSectionDeck(section.course_id, section.section_id).catch(() => null)
  if (!row || row.body_format !== 'deck' || !row.deck_html) return new DeckRunState()
  const meta = deckMetaOf(row)
  return new DeckRunState({
    fragment: row.deck_html,
    version: meta.version,
    objectives: meta.objectives,
    takeaways: meta.takeaways,
  })
}

/** 重试的首条用户消息：页版只关心「案例股选了没、页面存到第几版」。 */
export async function deckResyncKickoffOf(section: SectionRow): Promise<string> {
  const [deck, stocks] = await Promise.all([
    findSectionDeck(section.course_id, section.section_id).catch(() => null),
    quotesRepo.listCaseStocks(section.course_id, section.section_id).catch(() => []),
  ])
  const meta = deck ? deckMetaOf(deck) : null
  const progress = [
    stocks.length > 0
      ? `- 案例股：已写（${stocks.map((row) => `${row.code} ${row.name}`).join('、')}）`
      : '- 案例股：未写',
    deck?.body_format === 'deck' && deck.deck_html && meta
      ? `- 页面：已保存第 ${meta.version} 版（${meta.pages} 页）${meta.objectives.length > 0 ? `\n- 教学目标：${meta.objectives.join('；')}` : ''}${meta.takeaways.length > 0 ? `\n- 带走的判断：${meta.takeaways.join('；')}` : ''}`
      : '- 页面：未写',
  ].join('\n')
  return promptText('production.deck.resync', { progress })
}

/** 工具行的紧凑参数摘要（教师视角：页数 / 几处修改 / 看什么，不甩 HTML 原文）。 */
function deckArgsSummaryOf(name: string, args: Record<string, unknown> | undefined): string {
  const input = args ?? {}
  switch (name) {
    case 'save_page': {
      const html = typeof input.html === 'string' ? input.html : ''
      return `${(html.length / 1000).toFixed(1)}k 字`
    }
    case 'edit_page':
      return Array.isArray(input.edits) ? `${input.edits.length} 处` : ''
    case 'look': {
      const theme = input.theme === 'dark' ? '深色' : '浅色'
      const size = input.size === 'narrow' ? '窄屏' : '宽屏'
      const selector = typeof input.selector === 'string' && input.selector ? ` ${clip(input.selector, 20)}` : ''
      return `${theme} · ${size}${selector}`
    }
    case 'inspect_bars':
      return typeof input.code === 'string' ? clip(input.code, 20) : ''
    case 'write_case_stocks':
      return Array.isArray(input.stocks) ? `${input.stocks.length} 只` : ''
    case 'submit_review':
      return input.verdict === 'pass' ? '交稿' : '需返工'
    case 'search_source_units':
      return typeof input.query === 'string' && input.query ? `「${clip(input.query, 26)}」` : ''
    case 'read_source_unit':
      return typeof input.unitId === 'string' && input.unitId ? clip(input.unitId, 26) : ''
    default: {
      // 外部工具走默认分支：入参可能带凭据，摘录前先脱敏。
      const raw = JSON.stringify(redactValue(input) ?? {})
      if (raw === '{}') return ''
      return clip(raw, 40)
    }
  }
}

function toolOutcomeOf(output: unknown): { ok: boolean; summary: string | null } {
  const outcome = teacherToolOutcomeOf(output)
  return {
    ok: outcome.ok,
    summary: outcome.summary === null ? null : redactText(clip(outcome.summary, 120)),
  }
}

/** ai_run 对账（与文章版同一 FIFO 口径）：只认节 Agent 自己的模型调用。 */
async function takeSectionAiRunId(sectionId: string, used: Set<string>, since: Date): Promise<string | null> {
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
 * 执行一节页版课件的一次 agent 运行。
 * 返回 fatal：SectionRunContext 记下的 FATAL 原因（同工具三连拒）——engine 据此挂起本节。
 * 外层墙钟与文章版同口径；模型中途崩溃 / 超时抛错给 engine 走节级重试分级。
 */
export async function runDeckSectionAgent(fields: {
  section: SectionRow
  jobId: string
  ctx: SectionRunContext
  attempt: number
  threadId?: string | null
  runId?: string | null
  hub?: SectionLiveHub
  lastError?: string
  fetchImpl?: FetchLike
}): Promise<{ fatal?: string }> {
  const { section, ctx } = fields
  const model = new TrendChatModel({
    task: 'content.section_agent',
    purpose: 'llm',
    refType: 'production_section',
    refId: ctx.sectionRowId,
    maxTokens: DECK_LLM_MAX_TOKENS,
    timeoutMs: DECK_LLM_TIMEOUT_MS,
    streaming: true,
    ...(fields.fetchImpl ? { fetchImpl: fields.fetchImpl } : {}),
  })
  const threadId = fields.threadId ?? null
  const runId = fields.runId ?? null
  const since = new Date(Date.now() - SECTION_AI_RUN_LOOKBACK_MS)
  const brief = renderBrief(await sectionBriefOf(section.course_id, section).catch((err: unknown) => {
    console.log(`[production] 节 ${section.course_id}/${section.section_id} 简报装配失败：${err instanceof Error ? err.message : String(err)}`)
    return null
  }))
  const state = await deckStateOf(section)
  const threadKey =
    retryKindOf(fields.lastError) === 'fresh'
      ? deckAttemptKey(section.course_id, section.section_id, fields.attempt)
      : deckCheckpointerKey(section.course_id, section.section_id)
  const kickoff = fields.lastError
    ? await deckResyncKickoffOf(section)
    : promptText('production.deck.kickoff')
  const tools = buildDeckTools(ctx, section, state)
  const agent = createAgent({
    model,
    tools,
    checkpointer: await getCheckpointer(),
    systemPrompt: deckPrompt(section, { lastError: fields.lastError, brief }),
    middleware: [
      createPatchToolCallsMiddleware(),
      createDeckImageMiddleware(state.images),
      createRepeatGuardMiddleware({
        message: (tool, count) => promptText('production.tool.repeatGuard', { tool, count: String(count) }),
      }),
    ],
  })
  const clock = AbortSignal.timeout(DECK_WALL_CLOCK_MS)
  const config = {
    configurable: { thread_id: threadKey },
    signal: clock,
    recursionLimit: DECK_RECURSION_LIMIT,
  }
  const sink: SectionLiveSink | null = fields.hub ? fields.hub.sink(section.section_id, section.title) : null
  const flushIteration = createIterationFlusher({
    threadId,
    runId,
    sectionTitle: section.title,
    takeAiRunId: (used) => takeSectionAiRunId(ctx.sectionRowId, used, since),
    ...(threadId && runId
      ? { recordTrace: traceWriterFor({ threadId, runId, courseId: section.course_id, lane: 'section' }) }
      : {}),
    labelOf,
    opOf,
  })
  try {
    await consumeAgentStream({
      agent,
      input: { messages: [{ role: 'user', content: kickoff }] },
      config,
      flush: flushIteration,
      live: sink ? { ...sink, tick: () => fields.hub?.tick() ?? Promise.resolve() } : null,
      argsSummaryOf: deckArgsSummaryOf,
      toolResultOf: toolOutcomeOf,
      labelOf,
      opOf,
    })
  } finally {
    if (ctx.coercedCount > 0) {
      console.log(
        `[production] 节 ${section.course_id}/${section.section_id} 传输归一化 ${ctx.coercedCount} 次（${ctx.coercedSummary()}）`,
      )
    }
  }
  return { ...(ctx.fatalReason ? { fatal: ctx.fatalReason } : {}) }
}
