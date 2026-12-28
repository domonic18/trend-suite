import 'server-only'
import type { DynamicStructuredTool } from '@langchain/core/tools'
import { z } from 'zod/v4'
import {
  ARTIFACTS_PER_SECTION_MAX,
  ARTIFACT_DESIGN_MAX_CHARS,
  ASSERTION_RULES,
  CALC_FORMULAS,
  DIAGRAM_TEMPLATE_GUIDE,
  DIAGRAM_TEMPLATE_NAMES,
  artifactBriefList,
  batchWidgetDraftList,
  calcFormulaRuleText,
  designDraftProduct,
  figureDraftProduct,
  rejectCodesOf,
  replayWidgetDraftList,
  type InteractiveArtifactBrief,
  type SectionDesign,
} from '@trend-suite/contracts'
import { normalizeAnchors, parseDsl } from '@trend-suite/dsl'
import { LlmError } from '@/server/llm/errors'
import { persistCaseStocks, readbackQuotes, syncQuotesForSection } from '@/server/content/quotes/service'
import { validateDsl } from '@/server/content/textbook/validator'
import { loadValidatorDeps } from '@/server/content/textbook/validator-deps'
import { persistFigures, type FigureSpec } from '@/server/content/textbook/figures-service'
import * as textbookRepo from '@/server/content/textbook/repo'
import { persistWidgets, replayMarketAvailable } from '@/server/content/widgets/service'
import { isCancelRequested } from '@/server/pipeline/jobs/repo'
import { listSourceUnitsByCourse } from '@/server/pipeline/processing/repo'
import { promptText } from '@/server/prompts/catalog'
import { artifactUnavailableReason, generateAndPersistArtifacts } from './artifact-service'
import { evidenceTools } from './evidence'
import { dropSectionFigures, listOrphanFigures } from './figure-orphans'
import { runQualityGate } from './quality/gate'
import { formatIssues, formatWidgetIssues } from './issues'
import { MAX_TOOL_REJECTS } from './limits'
import {
  LOAD_TOOLS_NAME,
  directoryEntries,
  loadToolsResult,
  type ToolDirectoryEntry,
  type ToolDirectoryTool,
} from './tool-directory'
import {
  completeSectionRun,
  findSection,
  saveSectionDesign,
  sectionProductCounts,
  type SectionRow,
} from './repo'
import {
  coerceToSchema,
  collectSchemaIssues,
  createDeferredTool,
  formatSchemaIssues,
  needsUnitCandidates,
  withNearestUnitIds,
} from './schema-errors'
import {
  BRANCHING_SCENARIO_EXAMPLE_JSON,
  CALC_TRAINER_EXAMPLE_JSON,
  KLINE_ANNOTATOR_EXAMPLE_JSON,
  SECTION_DRAFT_ANNOTATION_EXAMPLE,
  SECTION_DRAFT_BLOCK_ANTI_EXAMPLE,
  SECTION_DRAFT_BOARD_EXAMPLE,
  SECTION_DRAFT_JSON_BLOCK_EXAMPLE,
  STEP_REVEAL_EXAMPLE_JSON,
} from './widget-examples'

/**
 * 节 Agent 的产物工具集（arch/05 §6 节级 Agent）：
 * 一节一次 agent 运行，模型经八个 write_* 产物工具分产物落库（另有 drop_figures
 * 清理用不上的图示）——完整 schema 照常发给
 * 模型（模型看得见字段与取值域），但形状校验延迟到 func 内（createDeferredTool）：
 * 形状不过与云端复检拒绝同样走 ctx.reject——照常发 on_tool_start/end 回调、计入
 * 三连拒熔断，模型只拿到字段级中文诊断，不回显入参 JSON。拒绝时返回
 * `REJECTED: 原因` 字符串让模型**同对话自纠**（这是与旧九步「外层回灌重启 agent」
 * 的关键差异：拒绝不再烧整轮）。同一产物累计 MAX_TOOL_REJECTS 次拒绝 → `FATAL:`
 * （节挂起，原因带回去喂重试提示词）。
 * 每个工具入口前置取消检查——停止粒度是工具边界，在途工具落定即停，不会有半成品。
 */

// ---------------------------------------------------------------- 工具运行上下文

/** 节级拒绝遥测快照（engine 收口时打结构化日志，验收口径按它前后对比，arch/05 §7）。 */
export type SectionRejectStats = {
  /** 实际执行的工具调用次数（取消的不算）。 */
  calls: number
  /** 拒绝次数（schema 不过 + 复检拒绝，含 FATAL 那次）。 */
  rejects: number
  /** 拒绝率 = rejects / calls（无调用时 0）。 */
  rejectRate: number
  byTool: Record<string, number>
  /** 按「工具:遥测码」计数（码表见 contracts rejectCodesOf）。 */
  byCode: Record<string, number>
  /** 被拒过、之后同对话重交通过的工具数（自纠成功的口径）。 */
  recovered: number
  /** 收口时仍处于「拒后未通过」的工具（挂起或运行中断时非空；拒→过→再拒的也算）。 */
  unrecovered: string[]
  fatal: boolean
}

export class SectionRunContext {
  readonly courseId: string
  readonly sectionId: string
  /** 节行 id：创意槽位调用的 refId 与节 Agent 一致（ai_runs 按 production_section 对账）。 */
  readonly sectionRowId: string
  readonly jobId: string
  /** 连续拒绝计数（熔断用，accept 清零）。 */
  private rejects = new Map<string, number>()
  private coerced = new Map<string, number>()
  /** 遥测累计值（不清零）：调用数、按工具/按「工具:码」的拒绝分布、自纠成功的工具。 */
  private callCounts = new Map<string, number>()
  private rejectTotals = new Map<string, number>()
  private rejectByCode = new Map<string, number>()
  private recoveredTools = new Set<string>()
  /** 当前处于「拒后未通过」的工具（accept 移出；收口时仍在其中的即未纠）。 */
  private pendingRecovered = new Set<string>()
  /** FATAL 后由 runSectionAgent 读取：节挂起原因。 */
  fatalReason: string | null = null
  /** 本轮确实读到过停止请求（锁存）：revokeCancel 会清请求，但轮次按 stopped 认。 */
  cancelSeen = false
  /** 互动实验降级原因（教师口径）：run_ended 收口摘要让人看见「本节没有互动实验、为什么」。 */
  artifactDegraded: string | null = null
  /** 孤儿图软评审只提醒一次（防死循环）：仍不引用就放行，交质量复核按凑数图扣分。 */
  orphanReminded = false

  constructor(fields: { section: SectionRow; jobId: string }) {
    this.courseId = fields.section.course_id
    this.sectionId = fields.section.section_id
    this.sectionRowId = fields.section.id
    this.jobId = fields.jobId
  }

  get coercedCount(): number {
    let total = 0
    for (const count of this.coerced.values()) total += count
    return total
  }

  recordCoercion(tool: string): void {
    this.coerced.set(tool, (this.coerced.get(tool) ?? 0) + 1)
  }

  coercedSummary(): string {
    return [...this.coerced].map(([tool, count]) => `${tool}×${count}`).join('、')
  }

  /** 工具实际执行计数（遥测分母；取消返回在计数之前，不算调用）。 */
  recordCall(tool: string): void {
    this.callCounts.set(tool, (this.callCounts.get(tool) ?? 0) + 1)
  }

  /** 取消请求是否已下达（每个工具入口检查一次）；读到即锁存。 */
  async cancelled(): Promise<boolean> {
    const requested = await isCancelRequested(this.jobId)
    if (requested) this.cancelSeen = true
    return requested
  }

  private unitIdsPromise: Promise<readonly string[]> | null = null

  /**
   * 本课程真实素材单元 id 候选（形状失败里的 su_ id 写错时给最近似候选）：
   * 首次用到时从库取一次并缓存；取库失败退化为空（诊断不因取数失败而丢，测试可覆写）。
   */
  unitIdCandidates(): Promise<readonly string[]> {
    this.unitIdsPromise ??= (async () => {
      try {
        const rows = await listSourceUnitsByCourse(this.courseId)
        return rows.map((row) => row.id)
      } catch {
        return []
      }
    })()
    return this.unitIdsPromise
  }

  /**
   * 产物拒绝：返回给模型的文本；达上限时置 fatal 并返回 FATAL 文本。
   * codes 是遥测码（schema 失败传 `schema:<issue.code>`；缺省按原因串结构归类）。
   */
  reject(tool: string, reason: string, codes?: readonly string[]): string {
    const count = (this.rejects.get(tool) ?? 0) + 1
    this.rejects.set(tool, count)
    this.rejectTotals.set(tool, (this.rejectTotals.get(tool) ?? 0) + 1)
    this.pendingRecovered.add(tool)
    // 每次拒绝每个码只计一次：一条拒绝串可带多条同码 issue，按条累加会让分布失真。
    for (const code of new Set(codes ?? rejectCodesOf(reason))) {
      const key = `${tool}:${code}`
      this.rejectByCode.set(key, (this.rejectByCode.get(key) ?? 0) + 1)
    }
    if (count >= MAX_TOOL_REJECTS) {
      this.fatalReason = promptText('production.tool.fatalReason', { tool, count, reason })
      return promptText('production.tool.fatal', { reason: this.fatalReason })
    }
    return promptText('production.tool.rejected', { reason, tool })
  }

  /** 产物通过：清该工具的连续拒绝计数（同一产物修好后再犯从头数）；拒过后通过记一次自纠。 */
  accept(tool: string): void {
    if (this.pendingRecovered.delete(tool)) this.recoveredTools.add(tool)
    this.rejects.delete(tool)
  }

  /** 拒绝遥测快照：节运行收口时由 engine 打结构化日志。 */
  rejectStats(): SectionRejectStats {
    let calls = 0
    for (const count of this.callCounts.values()) calls += count
    let rejects = 0
    const byTool: Record<string, number> = {}
    for (const [tool, count] of this.rejectTotals) {
      rejects += count
      byTool[tool] = count
    }
    const byCode: Record<string, number> = {}
    for (const [key, count] of this.rejectByCode) byCode[key] = count
    return {
      calls,
      rejects,
      rejectRate: calls > 0 ? Math.round((rejects / calls) * 10_000) / 10_000 : 0,
      byTool,
      byCode,
      recovered: this.recoveredTools.size,
      unrecovered: [...this.pendingRecovered],
      fatal: this.fatalReason !== null,
    }
  }
}

const CANCELED = promptText('production.tool.canceled')

// ---------------------------------------------------------------- 产物 schema（zod/v4 实例，第一层形状关）

// 案例股（arch/06 §5.1）：2–4 只，窗口不早于 2024-03（更早用 1w）。
const caseStockProduct = (): z.ZodType =>
  z.object({
    stocks: z
      .array(
        z.object({
          code: z.string().regex(/^\d{6}$/),
          name: z.string().min(1).max(20),
          exchange: z.enum(['SH', 'SZ']),
          period: z.enum(['1d', '1w']),
          windowStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          windowEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          events: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), label: z.string().min(1).max(30) })).max(5),
        }),
      )
      .min(2)
      .max(4),
  })

// 图示四路（arch/05 §8）：diagram 的 params 就是模板参数形状（契约包 figure-draft.ts）。
const figureSpecProduct = (): z.ZodType => figureDraftProduct

// 正文：DSL 成篇。
const sectionDraftProduct = z.object({
  markdown: z.string().min(200).max(30_000),
})

// 评审结论。
const reviewProduct = z.object({
  verdict: z.enum(['pass', 'needs_work']),
  notes: z.string(),
})

// ---------------------------------------------------------------- 复检（第二层，自旧 engine.ts 迁入）

/** 图示摘要按 kind 计数（「图示 5 张：关键帧 3 · 示意图 2」），零类不列。 */
function figureSummary(specs: FigureSpec[]): string {
  const byKind = new Map<string, number>()
  for (const spec of specs) byKind.set(spec.kind, (byKind.get(spec.kind) ?? 0) + 1)
  const zh: Record<string, string> = { keyframe: '关键帧', diagram: '示意图', svg: '矢量图', generated: '装饰图' }
  const parts = [...byKind].map(([kind, count]) => `${zh[kind]} ${count}`)
  return `图示 ${specs.length} 张${parts.length > 0 ? `：${parts.join(' · ')}` : ''}`
}

/**
 * 正文三层校验的后两层：解析 → 语义全表 → **全过才整体落列**（绝不部分落库）。
 * 返回 rejected=null 表示通过（已落库）；notes 收集非阻塞软提醒。
 */
async function recheckSectionDraft(
  courseId: string,
  sectionId: string,
  markdown: string,
): Promise<{ rejected: string | null; notes: string[] }> {
  let ast: ReturnType<typeof parseDsl>
  try {
    ast = parseDsl(markdown)
  } catch (err) {
    return { rejected: `正文语法错误：${(err as Error).message}`, notes: [] }
  }
  const deps = await loadValidatorDeps(courseId, sectionId)
  const notes: string[] = []
  const issues = validateDsl(ast, deps, notes)
  if (issues.length > 0) {
    return { rejected: formatIssues('正文复检拒绝', issues), notes }
  }
  await textbookRepo.saveSectionBody({
    courseId,
    sectionId,
    dslVersion: ast.version,
    body: markdown,
  })
  return { rejected: null, notes }
}

/**
 * 评审放行前的产物齐备硬校验（结构性兜底，防自评漏判）。
 * soft=true 表示只缺教学设计——缺设计走软评审（REVIEW: 串，不计熔断）；
 * 案例股/图示/正文任一缺失仍是硬拒绝（计入三连拒）。
 */
async function missingProducts(courseId: string, sectionId: string): Promise<{ text: string | null; soft: boolean }> {
  const [counts, section] = await Promise.all([
    sectionProductCounts(courseId, sectionId),
    findSection(courseId, sectionId),
  ])
  const missing: string[] = []
  if (!section?.design) missing.push('教学设计未写')
  if (counts.caseStocks < 2) missing.push('案例股不足 2 只')
  if (counts.figures < 1) missing.push('图示 0 张')
  if (section?.body_status !== 'draft') missing.push('正文未落库')
  if (missing.length === 0) return { text: null, soft: false }
  return { text: `产物不齐：${missing.join('、')}——先把缺的产物补齐再提交评审`, soft: missing.length === 1 }
}

/** 软评审串（不计熔断、不挂起）：模型照常读到的评审意见，前缀 REVIEW: 由 toolOutcomeOf 识别为 ok。 */
const SOFT_REVIEW_NOTE = '（软评审不计熔断、不挂起）'

// ---------------------------------------------------------------- 工具集

/**
 * 入参格式硬规矩：MiniMax 在长上下文下的高发病是数组包 {"item":[...]}、布尔写成
 * "true"、秒数写成毫秒（生产 2026-12-13 两轮撞满墙钟的取证结论）——形状进了 schema
 * 模型仍会犯，描述里明说一遍，拒绝诊断（formatSchemaError）再兜一层。
 */
const FORMAT_RULES =
  '- 入参格式：数组直接写 [...]，不要包成 {"item":[...]}；布尔值直接写 true/false，不加引号；数字直接写数字，不加引号。'

/** write_widgets 的描述（导出供范文漂移测试断言「范文确实进了描述」）。 */
export const WRITE_WIDGETS_DESCRIPTION = [
  '写入互动课件（12 类白名单中除 bar-replay-decision 与 interactive-artifact 外的 10 类，每批 1~8 份）。出题工艺按技能 section-interactives 执行（动笔前先 read_skill 读它：选型看要练的判断、出题前五问、选项与反馈口径——每份课件对应教学设计课件计划里的一个学员易错判断，没有要练的判断就不写，凑数的课件比没有更差）。动笔前 list_concepts 查术语表（mcq-quiz/flashcards/checklist 的术语引用必须出自它）、search_source_units 查 citations、list_figures 查本节已落库图示（image-juxtaposition 的 figureId 只能引用其中的 id）。共同规矩：',
  FORMAT_RULES,
  '- citations 至少 1 个真实素材单元 id；assertions 可省略（服务端自动补齐全部必带断言及默认参数，无需手填）。',
  '- 选择题硬规矩（mcq-quiz / pattern-quiz；完整出题前五问见技能 section-interactives）：选项标签中性（识图题写「图 A」「图 B」，不写形态特征）、题干不带判据；每个选项必带 explain——对讲依据、错讲错在哪个判断（一句，≤120 字）；答案唯一——除正确项外每个选项都能被本节判据明确否定。',
  '- 涉及图表的组件（pattern-quiz / kline-annotator / step-reveal / image-juxtaposition）给 generator（uptrend / downtrend / range / uptrend-platform / downtrend-platform）、seed、bars（20~120 根），绝不写 K 线数值——数值由生成器按 seed 复算；动笔前先调 preview_kline（同 generator/seed/bars）看清复算出的走势、shape 与 breakTolerance，再定趋势线锚点 / 标注 idx / 步骤窗口；step-reveal 的 markers 只需 idx 与 label（不必填 price）。',
  `- step-reveal 窗口与标记规则：${ASSERTION_RULES.markersInRange}。按这个范文的结构写：`,
  STEP_REVEAL_EXAMPLE_JSON,
  '- calc-trainer 按 formula 三选一（字段名、参数名与取值域都在 schema 里，不得自造参数名）：',
  ...CALC_FORMULAS.map((formula) => `  · ${calcFormulaRuleText(formula)}`),
  '  按这个范文的结构写（answer 必须与公式复算一致）：',
  CALC_TRAINER_EXAMPLE_JSON,
  `- kline-annotator 必带 explain（作答后讲解 1~3 句：为什么标准线取这两个锚点、区间内收盘不能跌破线的含义、画错会错在哪）；断言规则：${ASSERTION_RULES.trendlineTouches}；${ASSERTION_RULES.slopeRange}；${ASSERTION_RULES.noBreakBelow}。按这个范文的结构写（换 generator/seed 后锚点要按同样规则重新核验）：`,
  KLINE_ANNOTATOR_EXAMPLE_JSON,
  `- branching-scenario 关键规则：题干前提写全（持仓状态与成本、是否已确认、周期与窗口），后续节点承接上一选择；next / entryId / optimalPath 只能填本课件 nodes 里已定义的节点 id；选项走到尽头写 JSON null（不带引号）——"/" 等占位字符串不是节点 id，会被当场拒绝；${ASSERTION_RULES.optimalPathReachable}。按这个范文的结构写（citations 换成真实单元 id）：`,
  BRANCHING_SCENARIO_EXAMPLE_JSON,
  '- 服务端逐份程序证明各组件必带断言（如 mcq-quiz 的 answerUnique/termsInConcepts、kline-annotator 的 trendlineTouches/slopeRange/noBreakBelow、branching-scenario 的 graphAcyclic/allPathsTerminate/optimalPathReachable/feedbackNonEmpty 等）：通过的份先落库保留，未通过的份会返回精确原因；你只需修正失败份并传 merge="append" 补交（也可传完整列表默认 replace 覆盖）。',
].join('\n')

/** 八个产物工具 + 图示清理 + 取消感知的证据工具 + 渐进披露加载器。描述承载各产物自己的工艺规矩。 */
export function buildSectionTools(
  ctx: SectionRunContext,
  options?: { externalTools?: readonly ToolDirectoryTool[] },
): DynamicStructuredTool[] {
  /** 目录条目在全部工具构建完后填充（load_tools 的 func 运行时才读它）。 */
  const entries: ToolDirectoryEntry[] = []
  const write = (
    name: string,
    description: string,
    productSchema: z.ZodType,
    run: (product: unknown) => Promise<string>,
  ): DynamicStructuredTool => {
    const schema = z.object({ product: productSchema })
    return createDeferredTool({
      name,
      description,
      schema,
      func: async (raw) => {
        if (await ctx.cancelled()) return CANCELED
        ctx.recordCall(name)
        const coerced = coerceToSchema(raw, schema)
        if (coerced.coerced) ctx.recordCoercion(name)
        const parsed = schema.safeParse(coerced.value)
        if (!parsed.success) {
          const issues = collectSchemaIssues(parsed.error, coerced.value, schema)
          const unitIds = needsUnitCandidates(issues) ? await ctx.unitIdCandidates() : []
          return ctx.reject(
            name,
            formatSchemaIssues(withNearestUnitIds(issues, unitIds)),
            issues.map((issue) => `schema:${issue.code}`),
          )
        }
        try {
          const result = await run(parsed.data.product)
          ctx.accept(name)
          return result
        } catch (err) {
          if (err instanceof LlmError) throw err
          return ctx.reject(name, err instanceof Error ? err.message : String(err))
        }
      },
    })
  }

  const writeSectionDesign = write(
    'write_section_design',
    [
      '撰写本节教学设计（设计先于制作，动笔写任何产物前先写它）：教学目标 2~4 条（每条 ≤60 字，写学员学完能做什么）、学员带走的判断 1~3 条（这节课让学员敢下哪些判断）、讲授顺序 3~7 步（讲—示—练的节奏）、图示计划（每张图先回答「这张图替我讲了哪句话」：intent 意图 + kind 选型 keyframe/generated/diagram/svg + subject 主体；素材里有对应画面优先 keyframe）、互动课件计划（最多 6 项，每个课件对应一个学员易错判断：练什么 skill + 变什么 controls + 看到什么 insight）。设计可重写——返工时按评审意见改设计再改产物。',
      FORMAT_RULES,
    ].join('\n'),
    designDraftProduct,
    async (product) => {
      const design = product as SectionDesign
      await saveSectionDesign(ctx.sectionRowId, design)
      return `教学设计已落库（目标 ${design.objectives.length} 条 · 图示计划 ${design.figures.length} 张 · 课件计划 ${design.interactives.length} 个）——后续产物按设计逐项制作`
    },
  )

  const writeCaseStocks = write(
    'write_case_stocks',
    '写入本节案例股清单（2–4 只最能支撑教学的 A 股）。每只给：6 位代码、名称、交易所 SH/SZ、K 线周期（1d 日线或 1w 周线）、时间窗 windowStart/windowEnd（YYYY-MM-DD，起 ≤ 止；日线窗口不得早于 2024-03，更早请用 1w）、≤5 个落在窗口内的事件锚点（date + ≤30 字说明，如财报日、行业政策日）。落库成功后服务端自动同步并读回行情（免模型），随后即可用行情类证据工具。\n' +
      FORMAT_RULES,
    caseStockProduct(),
    async (product) => {
      const count = await persistCaseStocks(ctx.courseId, ctx.sectionId, product)
      // 行情同步/读回是确定性步骤（免 LLM，与旧第 2/3 步同源）：案例股一落库即同步。
      const sync = await syncQuotesForSection(ctx.courseId, ctx.sectionId)
      const readback = await readbackQuotes(ctx.courseId, ctx.sectionId)
      const unavailable = sync.perStock.filter((item) => item.status === 'unavailable').length
      const note = unavailable > 0 ? `（${unavailable} 只源不可用，已用占位降级）` : ''
      const covered = readback.perStock.filter((item) => item.marketStatus === 'ok').length
      return `案例股 ${count} 只已落库${note}，行情读回 ${covered}/${readback.perStock.length} 只窗口覆盖完整。`
    },
  )

  const writeFigureSpec = write(
    'write_figure_spec',
    [
      '写入本节教学图示规格，按教学设计的图示计划逐张写；选型与 caption 口径按技能 section-figures 执行（动笔前先 read_skill 读它：每张图先回答「这张图替我讲了哪句话」，caption 是一句话结论 + 看哪里）。动笔前先 search_source_units 检索与本节主题相关的证据单元。数量宁缺毋滥——通常 2~4 张，上限是安全阀不是目标（硬上限：keyframe ≤6、diagram ≤4、svg ≤4、generated ≤2）：',
      '- keyframe 讲师原始画面帧（素材里有看得清的真实画面就优先它）：必带 unitId（search_source_units 返回的完整 id，原样复制——su_ 加 16 位十六进制，不增删字符、不可编造）与 caption；atMs 选讲师画完、指到关键处、字幕点题的那一帧（用 read_source_unit 看上下文再定，随手取中点常常是半张图），缺省取单元中点；优先传 atMs（该单元时间窗内的毫秒整数，与 search_source_units 的 startMs/endMs 同单位），也兼容 secHint（秒）。',
      `- diagram 参数化 SVG 示意图，template 只能取这四个之一（别把正文 DSL 块名如 cmp 或自造词当 template）：${DIAGRAM_TEMPLATE_NAMES.map((name) => `${name}（${DIAGRAM_TEMPLATE_GUIDE[name]}）`).join(' / ')}；params 按工具 schema 的模板形状填——不自造字段名、不把数组写成对象、数字不写成字符串。`,
      '- svg 自由教学矢量图：模板画不出的结构/逻辑/周期图自己画（结构图优先用 diagram，diagram 画不出才用 svg）。必带 caption 与 svg 原文，规矩：根元素 <svg> 必带 viewBox="minX minY 宽 高"（宽高比 0.4~4，缺 viewBox 直接拒）；元素只用 svg/g/path/rect/circle/ellipse/line/polyline/polygon/text/tspan/defs/marker/linearGradient/stop/clipPath/title/desc；颜色一律写主题变量（var(--p-ink) 墨色、var(--p-mut) 次要、var(--p-pri) 强调、var(--p-line) 线、var(--k-up) 涨、var(--k-down) 跌，或 none/currentColor/本图 url(#id)）——硬编码颜色（#fff、red、rgb()）一律拒，因为深色主题下必然不可读；文字只写在 <text>/<tspan> 里且字号 ≥10；整体 ≤48KB、≤400 个元素、嵌套 ≤12 层、图内文字 ≤4000 字（只标关键节点，不搬正文）。临摹讲师原片画面时可带 unitId 作证据锚（不可编造）。',
      '- generated 纯装饰图（章节扉页/氛围图，通常一节 0~1 张）：只给 caption 与 prompt（画面描述），禁止承载任何教学信息或具体数字——要讲概念走前三路。',
      '- 局部落库：同批内合法图示会直接落库并保留，若有失败项仅修正失败项后补交（或带原项幂等重交）即可。',
      FORMAT_RULES,
    ].join('\n'),
    figureSpecProduct(),
    async (product) => {
      const specs = ((product as { figures?: unknown } | null)?.figures ?? []) as FigureSpec[]
      const result = await persistFigures({ courseId: ctx.courseId, sectionId: ctx.sectionId, specs })
      if (result.issues.length > 0) {
        const label =
          result.persisted > 0
            ? `图示复检拒绝（本批已成功落库 ${result.persisted} 张合法图示并保留，仅补交修正项或带原项幂等重交即可）`
            : '图示复检拒绝'
        throw new Error(formatIssues(label, result.issues))
      }
      const noteText = result.notes.length > 0 ? `（备注：${result.notes.slice(0, 3).join('；')}）` : ''
      return `${figureSummary(specs)}已落库${noteText}`
    },
  )

  const dropFigures = write(
    'drop_figures',
    '删除本节用不上的已落库图示（figureIds 取自 list_figures）。只能删未被正文 :::figure 与课件引用的图——被引用的先改正文或课件再删；每节至少保留 1 张图示（评审硬校验）。删图不计产物失败、不占配额。',
    z.object({ figureIds: z.array(z.string().min(1).max(64)).min(1).max(16) }),
    async (product) => {
      const figureIds = ((product as { figureIds?: unknown } | null)?.figureIds ?? []) as string[]
      const result = await dropSectionFigures({ courseId: ctx.courseId, sectionId: ctx.sectionId, figureIds })
      if (result.deleted === 0 && result.blocked.length > 0) {
        throw new Error(`图示删除拒绝：${result.blocked.join('、')} 正被正文或课件引用——先移除引用再删`)
      }
      const parts = [`已删除 ${result.deleted} 张图示`]
      if (result.blocked.length > 0) parts.push(`未删（被正文/课件引用）：${result.blocked.join('、')}`)
      if (result.kept !== null) parts.push(`未删（评审硬校验要求每节至少保留 1 张图示，想删它先用 write_figure_spec 补新图）：${result.kept}`)
      if (result.unknown.length > 0) parts.push(`不存在（已忽略）：${result.unknown.join('、')}`)
      return parts.join('；')
    },
  )

  const writeReplayWidget = write(
    'write_replay_widget',
    [
      '写入逐根回放课件（type 固定 bar-replay-decision，1~2 份）：学员在真实 K 线上逐根推进，在关键位置做判断，揭晓后市是否验证了他的判断。动笔前先 read_skill 读技能 section-interactives（出题工艺：前提写全、答案唯一、选项与题面不剧透、每题讲为什么），再 list_case_stocks 查代码/周期/窗口、search_source_units 查证据单元、list_trading_days 查真实交易日、list_concepts 查术语、preview_case_bars 看判断点前后真实走势。规矩：',
      '- code/window/period 只能取自 list_case_stocks；citations 至少 1 个真实素材单元 id；assertions 可省略（服务端自动补齐）。',
      '- 判断点与正文同一口径：period 跟正文讲的周期一致（正文讲周线就传 "1w"）；选项不直写结论式的标签；每个选项必带 explain（≤120 字，对讲依据、错讲错在哪个判断）；revealText 讲「为什么是它」且不越界（只讲本题给定条件下能成立的判断）；判断点题设与 revealText 的行情描述先用 preview_case_bars 核对（周线的 ma60 即 60 周均线），不凭记忆写跨窗口结构断言。',
      '- ma：题干或正文判据涉及 M60 / 均线斜率时设 true（回放图叠加 MA5/10/60）；已揭示满 60 根 M60 才画得出来——判断点要落在第 60 根之后，且整窗总根数要 >60（1w 一年才 ~50 根，考 M60 得用足够长的窗口或改 1d）。',
      `- 判断点与标注规则：decisions ≥1 个判断点、annotations ≥1 条——${ASSERTION_RULES.decisionPointsGrounded}；${ASSERTION_RULES.revealMonotonic}；${ASSERTION_RULES.answerUnique}；${ASSERTION_RULES.annotationTermsGrounded}。`,
      '- 其余 10 类课件请用 write_widgets，不要混进来。',
      FORMAT_RULES,
    ].join('\n'),
    replayWidgetDraftList,
    async (product) => {
      if (!(await replayMarketAvailable(ctx.courseId, ctx.sectionId))) {
        // 降级（arch/06 §5.4）：行情源不可用 → 不产回放课件，也不算失败。
        return 'SKIPPED: 行情源不可用，本节无回放课件——正文里不要写 :::replay。'
      }
      const result = await persistWidgets({
        courseId: ctx.courseId,
        sectionId: ctx.sectionId,
        drafts: (product as { widgets?: unknown[] } | null)?.widgets ?? [],
        mode: 'replay',
      })
      if (result.issues.length > 0) {
        const label =
          result.persisted > 0
            ? `回放课件复检拒绝（本批已成功落库 ${result.persisted} 份合法回放课件并保留，仅补交修正项即可）`
            : '回放课件复检拒绝'
        throw new Error(formatWidgetIssues(label, result.issues))
      }
      return `回放课件 ${result.persisted} 份已落库`
    },
  )

  const writeWidgets = write(
    'write_widgets',
    WRITE_WIDGETS_DESCRIPTION,
    batchWidgetDraftList,
    async (product) => {
      const payload = (product as { widgets?: unknown[]; merge?: 'replace' | 'append' } | null) ?? {}
      const result = await persistWidgets({
        courseId: ctx.courseId,
        sectionId: ctx.sectionId,
        drafts: payload.widgets ?? [],
        mode: 'batch',
        ...(payload.merge ? { merge: payload.merge } : {}),
      })
      if (result.issues.length > 0) {
        const label =
          result.persisted > 0
            ? `课件复检拒绝（本批已成功落库 ${result.persisted} 份合法课件并保留，仅修正失败项后传 merge="append" 补交即可，也可传完整列表替换）`
            : '课件复检拒绝'
        throw new Error(formatWidgetIssues(label, result.issues))
      }
      return `课件 ${result.persisted} 份已落库`
    },
  )

  const writeInteractiveArtifact = write(
    'write_interactive_artifact',
    [
      `生成本节互动实验 / 富内容块（可选产物，每节 ≤${ARTIFACTS_PER_SECTION_MAX} 个）：你只写实验脚本（brief），HTML 由创意模型按脚本生成、在沙箱 iframe 里运行——不要自己写 HTML/CSS/JS。脚本工艺与范例按技能 section-interactives 的富内容块条执行（动笔前先 read_skill 读它）：只为「控件操作才讲得清」的内容写实验（仓位回撤模拟、周期对照、参数实验等），声明式课件能表达的就走 write_widgets；要有明确的变量、即时的反馈和一句可带走的结论。动笔前 search_source_units 查 citations、list_case_stocks 查案例股。规矩：`,
      '- key：小写字母/数字/连字符（如 position-lab）；同 key 重交即覆盖更新（list_widgets 可查已有 key，覆盖不占配额）；title ≤40 字。',
      `- goal 是学员实验目标（≤300 字）；design 是交互设计脚本（≤${ARTIFACT_DESIGN_MAX_CHARS} 字）：写清画面分区、控件与取值范围、每次操作后学员看到什么、反馈文案（讲「为什么」）、引用哪些真实数据、结束时的结论句——只写意图，不写代码，也不要规定行数 / 控件个数这类实现细节（创意槽位按排版与视觉指引自行实现）。`,
      '- stockCodes 可选（≤3 只，只能取自 list_case_stocks）：只有实验需要真实行情时才给，行情由沙箱只读桥注入、创意模型不会手编股价。',
      '- 落库后正文用 :::lab key=<key> caption="标题" 把它内联到讲对应内容的地方（正文在互动实验之后写）；本节没有实验就不要写 :::lab。',
      '- 服务端静态安检 + 脚本语法校验：首版不过会自动带反馈重试一次，仍不过才 REJECTED（附逐条原因，修正脚本后重交）；创意模型不可用时返回 SKIPPED（不算失败，继续其余产物）。',
      FORMAT_RULES,
    ].join('\n'),
    artifactBriefList,
    async (product) => {
      const briefs = ((product as { artifacts?: unknown } | null)?.artifacts ?? []) as InteractiveArtifactBrief[]
      const result = await generateAndPersistArtifacts({
        courseId: ctx.courseId,
        sectionId: ctx.sectionId,
        sectionRowId: ctx.sectionRowId,
        briefs,
      })
      const failures = result.outcomes.flatMap((outcome) =>
        outcome.ok ? [] : [`${outcome.label}两次尝试仍不过：${outcome.reason}`],
      )
      if (result.issues.length > 0 || failures.length > 0) {
        const head =
          result.persisted > 0
            ? `互动实验复检拒绝（本批已成功落库 ${result.persisted} 份合法实验并保留，仅补交修正项即可）`
            : '互动实验复检拒绝'
        const issueText = result.issues.length > 0 ? formatWidgetIssues(head, result.issues) : head
        throw new Error(failures.length > 0 ? `${issueText}；${failures.join('；')}` : issueText)
      }
      if (result.unavailable) {
        // 降级（对齐 arch/06 §5.4 回放口径）：创意模型不可用 → 不产实验、不计拒绝、不算失败。
        // 原因落 ctx（教师口径），节收口摘要拼接——降级不再静默。
        ctx.artifactDegraded = artifactUnavailableReason(result.unavailable.code)
        console.log(`[production] 节 ${ctx.courseId}/${ctx.sectionId} 互动实验降级：${result.unavailable.code}`)
        return `SKIPPED: ${ctx.artifactDegraded}，本节互动实验未生成（已落库 ${result.persisted} 份）——不算失败，继续其余产物，正文不要提未生成的实验。`
      }
      return `互动实验 ${result.persisted} 份已落库（沙箱内运行，课件页签可预览）`
    },
  )

  const writeSectionDraft = write(
    'write_section_draft',
    [
      '写入本节教材正文：一篇读得下去的教材级教学长文，1200~3000 字，DSL v3 成篇。文风按技能 section-style 执行（动笔前先 read_skill 读它：结论先行、一段一个意思、术语首现即定义、判断句必带依据、讲—示—练、不搬运转写、不写口语过场）；讲授顺序按教学设计的 flow。动笔前 search_source_units 查证据、list_concepts 查术语、list_case_stocks 查案例股、list_figures 查已落库图示。结构按课型自定（参考骨架：概念 → 判断依据 → 实例（[[stock:代码|名称]] 锚案例股讲透）→ 检查清单 → 常见误用），不必五段全写、也不必按此顺序——讲清一件事比凑齐段落重要；定义与判断依据必须有、实例与误用视课型取舍。DSL 规矩：',
      '- 事实段必带证据锚 [[unit:素材单元id|标签]]（id 来自 search_source_units，不可编造）。',
      '- 散文段支持 Markdown 子集：标题（##~####）、段落、无序/有序列表、任务列表（- [ ] / - [x]）、引用（>）、GFM 表格（表头下必须有 | --- | 对齐行）、**粗体**、*斜体*、`行内代码`；表格适合对照（如「位置 / 信号 / 力度」），引用适合老师原话。',
      '- 容器块白名单 :::cards :::think :::sidenote :::warn :::board :::bignum :::cmp :::timeline :::figure :::clip :::lab；写法首行 `:::指令 属性="值"`、末行 `:::`，正文写在两行之间；配额 think≤3、sidenote≤16、cards≤4、figure≤8、clip≤3、lab≤4。',
      '- :::think / :::warn 必带 title（1~50 字），:::warn 另带 variant（def/rule/misuse/risk 之一）；正文上限：:::think 1~800 字，:::warn / :::sidenote / :::board 1~500 字；:::sidenote 必带 title（优先用 list_concepts 中的术语，也允许解释本节衍生词）；:::board 必带 unitId 且正文 1~500 字（不能只有属性没有正文）。:::board 正例：',
      SECTION_DRAFT_BOARD_EXAMPLE,
      '- JSON 块（:::cards / :::bignum / :::cmp / :::timeline）与 :::annotation 的 JSON 一律写在首行指令与末行 ::: 之间的正文位置，绝不能写在指令行上（写在指令行上 body 为空，整篇会被拒）。cards → {"items":[{"num":"1","title":"…","desc":"…"}]}（1~6 条）；bignum → {"items":[{"label":"…","value":"…","note":"…"}]}（1~3 条）；cmp → {"title":"…","left":{"head":"…","items":["…"]},"right":{"head":"…","items":["…"]}}；timeline → {"events":[{"date":"YYYY-MM-DD","title":"…","desc":"…"}]}（3~8 条）。:::cmp 正例：',
      SECTION_DRAFT_JSON_BLOCK_EXAMPLE,
      '反例（JSON 写在指令行上、:::board 只有属性——都是错的，会被拒绝）：',
      SECTION_DRAFT_BLOCK_ANTI_EXAMPLE,
      '- :::figure figureId 只能引用 list_figures 返回的 id，caption 必填（1~200 字）；:::clip 只能裁所引素材单元窗内 60s 以内片段（assetId/unitId/caption 必填；时间窗优先用 fromMs/toMs 毫秒整数，与 startMs/endMs 同单位，也兼容 from/to 秒）。',
      '- v2 溯源块：:::annotation 老师标注卡——unitId/assetId/code/kind（structure/invalidation/rhythm）/atMs（毫秒，落在该素材单元时间窗内）必填，body 是写在两行之间的 JSON {"d":"YYYY-MM-DD","label":"…","quote":"老师原话","glossary":["术语"]}，d 必须是该股案例窗内的真实交易日、glossary 术语出自 list_concepts；:::annotation 正例：',
      SECTION_DRAFT_ANNOTATION_EXAMPLE,
      '- :::replay 正文内嵌逐根回放入口——code 与 caption 必填，code 只能取你用 write_replay_widget 已落库课件的 code（没有回放课件就别写 :::replay）。',
      '- :::lab 正文内联互动实验（富内容块）——key 必填（1~40 字符，小写字母/数字/连字符），caption 可选（1~200 字）；key 只能取你用 write_interactive_artifact 已落库实验的 key（没有实验就别写 :::lab），写在讲对应内容的地方、别全堆到文末。',
      '- 全过校验才整体落库，任一容器块/锚点不合法都会被整体拒绝并指名问题。',
    ].join('\n'),
    sectionDraftProduct,
    async (product) => {
      const markdown = (product as { markdown?: unknown } | null)?.markdown
      if (typeof markdown !== 'string' || markdown.trim() === '') {
        throw new Error('正文复检拒绝：产物缺少 markdown 字段')
      }
      const { markdown: normalized, fixed } = normalizeAnchors(markdown)
      const { rejected, notes } = await recheckSectionDraft(ctx.courseId, ctx.sectionId, normalized)
      if (rejected) throw new Error(rejected)
      const noteText = notes.length > 0 ? `（软提醒：${notes.slice(0, 3).join('；')}）` : ''
      const fixedText = fixed > 0 ? `（已把 ${fixed} 处单括号证据锚规范为 [[unit:id|标签]]——证据锚写双括号）` : ''
      return `正文 ${normalized.length} 字已落库${fixedText}${noteText}`
    },
  )

  const submitReview = write(
    'submit_review',
    '提交本节评审结论（最后一个动作）：verdict=pass 表示全部产物自审通过；needs_work 表示发现问题（服务端把意见作为软评审返回：按意见修正后重新 submit_review，不计熔断、不挂起）。pass 时服务端会硬校验产物齐备（案例股≥2、图示≥1、正文已落库；教学设计缺失走软评审），不齐会被拒绝；落库但未被正文 :::figure / 课件引用的图示会先以 REVIEW 提醒一次（补引用或用 drop_figures 删除）；齐备后再过质量复核——首评不达标会以 REVIEW 返回问题清单让你返工一轮，返工后仍不达标则放行并标记「质量待改」。',
    reviewProduct,
    async (product) => {
      const { verdict, notes } = (product ?? {}) as { verdict?: string; notes?: string }
      if (verdict !== 'pass') {
        // 软评审：模型自评 needs_work 不是校验失败，不走拒绝计数（旧口径「连着 needs_work
        // 也烧熔断」会把主动返工的节推向挂起）。
        return `REVIEW: 评审结论 needs_work${notes ? `：${notes}` : ''}——修正问题产物后重新提交评审${SOFT_REVIEW_NOTE}`
      }
      const missing = await missingProducts(ctx.courseId, ctx.sectionId)
      if (missing.text) {
        if (missing.soft) return `REVIEW: 评审未放行：${missing.text}${SOFT_REVIEW_NOTE}`
        throw new Error(`评审放行拒绝：${missing.text}`)
      }
      // 孤儿图（落库但无人引用 = 凑数图）：确定性检查，只软评审提醒一次——
      // 仍不引用就放行，由质量复核按凑数图扣分（绝不因孤儿图挂节）。
      if (!ctx.orphanReminded) {
        const orphans = await listOrphanFigures(ctx.courseId, ctx.sectionId)
        if (orphans.length > 0) {
          ctx.orphanReminded = true
          const listing = orphans.map((row) => `${row.id}（${row.caption.slice(0, 24)}）`).join('、')
          return `REVIEW: ${orphans.length} 张图示已落库但没被正文引用——在讲解对应内容处补 :::figure 块（caption 写一句话结论 + 看哪里），用不上的用 drop_figures 删除：${listing}${SOFT_REVIEW_NOTE}`
        }
      }
      // 质量门禁（arch/05 §7.1）：硬校验全过后、翻 complete 前复核——不达标返工一轮
      // （REVIEW 软评审串），再不达标放行标记；门禁自身的意外异常也跳过，绝不因复核挂节。
      const gate = await runQualityGate(ctx.courseId, ctx.sectionId).catch((err: unknown) => {
        console.log(`[production] 节 ${ctx.courseId}/${ctx.sectionId} 质量门禁跳过：${err instanceof Error ? err.message : String(err)}`)
        return null
      })
      if (gate?.kind === 'revise') return gate.review
      await completeSectionRun(ctx.courseId, ctx.sectionId, 'pass')
      return gate?.kind === 'flagged' ? promptText('production.tool.qualityFlagged') : 'ok'
    },
  )

  // 证据工具与产物工具共用取消检查与拒绝计数（schema 失败同样计入熔断）。
  const evidence = evidenceTools(ctx.courseId, ctx.sectionId, ctx)

  const loadToolsSchema = z.object({
    query: z.string().min(1).max(160).optional().describe('按中文用途检索要加载的写工具'),
    tool: z.string().min(1).max(128).optional().describe('按工具名加载（如 write_section_draft）'),
  })
  const loadTools = createDeferredTool({
    name: LOAD_TOOLS_NAME,
    description:
      '加载默认折叠的重型写工具：参数二选一——{"query":"中文用途"}（如 "写正文"、"教学图示"）按用途检索，或 {"tool":"工具名"} 按名加载。返回 {"ok":true,"loaded":[...]}；加载过的工具之后可直接调用（全程有效，不必重复加载）。只读本地工具目录，不访问网络或数据库。',
    schema: loadToolsSchema,
    func: async (raw) => {
      if (await ctx.cancelled()) return CANCELED
      ctx.recordCall(LOAD_TOOLS_NAME)
      const coerced = coerceToSchema(raw, loadToolsSchema)
      if (coerced.coerced) ctx.recordCoercion(LOAD_TOOLS_NAME)
      const parsed = loadToolsSchema.safeParse(coerced.value)
      if (!parsed.success) {
        const issues = collectSchemaIssues(parsed.error, coerced.value, loadToolsSchema)
        return ctx.reject(
          LOAD_TOOLS_NAME,
          formatSchemaIssues(issues),
          issues.map((issue) => `schema:${issue.code}`),
        )
      }
      const result = loadToolsResult(entries, parsed.data as Record<string, unknown>)
      if (!result) {
        return ctx.reject(
          LOAD_TOOLS_NAME,
          'load_tools 参数必须是 {"query":"..."} 或 {"tool":"..."} 二选一（非空字符串，只传一个键）',
          ['rule_violation'],
        )
      }
      ctx.accept(LOAD_TOOLS_NAME)
      return JSON.stringify(result)
    },
  })

  const builtinTools = [
    writeSectionDesign,
    writeCaseStocks,
    writeFigureSpec,
    dropFigures,
    writeReplayWidget,
    writeWidgets,
    writeInteractiveArtifact,
    writeSectionDraft,
    submitReview,
    loadTools,
    ...evidence,
  ]
  entries.push(...directoryEntries([...builtinTools, ...(options?.externalTools ?? [])]))
  return builtinTools
}
