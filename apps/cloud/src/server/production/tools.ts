import 'server-only'
import { DynamicStructuredTool } from '@langchain/core/tools'
import { z } from 'zod/v4'
import { AGENT_EVENT_KIND, batchWidgetDraftList, figureDraftProduct, replayWidgetDraftList } from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { LlmError } from '@/server/content/agents/llm'
import { insertEvent } from '@/server/agent-runtime/repo'
import { persistCaseStocks, readbackQuotes, syncQuotesForSection } from '@/server/content/quotes/service'
import * as quotesRepo from '@/server/content/quotes/repo'
import { conceptTerms } from '@/server/content/textbook/section-content'
import { validateDsl } from '@/server/content/textbook/validator'
import { persistFigures, type FigureSpec } from '@/server/content/textbook/figures-service'
import * as textbookRepo from '@/server/content/textbook/repo'
import * as widgetsRepo from '@/server/content/widgets/repo'
import { persistWidgets, replayMarketAvailable } from '@/server/content/widgets/service'
import { listSourceUnitsByCourse } from '@/server/pipeline/processing/repo'
import { isCancelRequested } from '@/server/pipeline/jobs/repo'
import { promptText } from '@/server/prompts/catalog'
import { evidenceTools } from './evidence'
import { formatIssues, formatWidgetIssues } from './issues'
import { MAX_TOOL_REJECTS } from './limits'
import { completeSectionRun, findSection, sectionProductCounts, type SectionRow } from './repo'
import { BRANCHING_SCENARIO_EXAMPLE_JSON } from './widget-examples'

/**
 * 节 Agent 的产物工具集（arch/05 §6 节级 Agent）：
 * 一节一次 agent 运行，模型经六个 write_* 工具分产物落库——工具 schema 是第一层
 * 形状关（模型看得见字段与取值域），工具 func 内做云端复检（第二层）+ 确定性落库
 * （第三层入口），拒绝时返回 `REJECTED: 原因` 字符串让模型**同对话自纠**（这是与旧
 * 九步「外层回灌重启 agent」的关键差异：拒绝不再烧整轮）。同一产物累计
 * MAX_TOOL_REJECTS 次拒绝 → `FATAL:`（节挂起，原因带回去喂重试提示词）。
 * 每个工具入口前置取消检查——停止粒度是工具边界，在途工具落定即停，不会有半成品。
 */

// ---------------------------------------------------------------- 工具运行上下文

export class SectionRunContext {
  readonly courseId: string
  readonly sectionId: string
  readonly jobId: string
  private rejects = new Map<string, number>()
  /** FATAL 后由 runSectionAgent 读取：节挂起原因。 */
  fatalReason: string | null = null
  /** 本轮确实读到过停止请求（锁存）：revokeCancel 会清请求，但轮次按 stopped 认。 */
  cancelSeen = false

  constructor(fields: { section: SectionRow; jobId: string }) {
    this.courseId = fields.section.course_id
    this.sectionId = fields.section.section_id
    this.jobId = fields.jobId
  }

  /** 取消请求是否已下达（每个工具入口检查一次）；读到即锁存。 */
  async cancelled(): Promise<boolean> {
    const requested = await isCancelRequested(this.jobId)
    if (requested) this.cancelSeen = true
    return requested
  }

  /** 产物拒绝：返回给模型的文本；达上限时置 fatal 并返回 FATAL 文本。 */
  reject(tool: string, reason: string): string {
    const count = (this.rejects.get(tool) ?? 0) + 1
    this.rejects.set(tool, count)
    if (count >= MAX_TOOL_REJECTS) {
      this.fatalReason = promptText('production.tool.fatalReason', { tool, count, reason })
      return promptText('production.tool.fatal', { reason: this.fatalReason })
    }
    return promptText('production.tool.rejected', { reason, tool })
  }

  /** 产物通过：清该工具的连续拒绝计数（同一产物修好后再犯从头数）。 */
  accept(tool: string): void {
    this.rejects.delete(tool)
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

// 图示三路（arch/05 §8）：diagram 的 params 就是模板参数形状（契约包 figure-draft.ts）。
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
  const zh: Record<string, string> = { keyframe: '关键帧', diagram: '示意图', generated: '装饰图' }
  const parts = [...byKind].map(([kind, count]) => `${zh[kind]} ${count}`)
  return `图示 ${specs.length} 张${parts.length > 0 ? `：${parts.join(' · ')}` : ''}`
}

/**
 * 正文三层校验的后两层：解析 → 语义全表 → **全过才整体落列**（绝不部分落库）。
 * 返回 null = 通过（已落库）；字符串 = 拒绝原因。
 */
async function recheckSectionDraft(
  courseId: string,
  sectionId: string,
  markdown: string,
): Promise<string | null> {
  let ast: ReturnType<typeof parseDsl>
  try {
    ast = parseDsl(markdown)
  } catch (err) {
    return `正文语法错误：${(err as Error).message}`
  }
  const [figureRows, unitRows, stocks, terms] = await Promise.all([
    textbookRepo.listFigures(courseId, sectionId),
    listSourceUnitsByCourse(courseId),
    quotesRepo.listCaseStocks(courseId, sectionId),
    conceptTerms(courseId),
  ])
  // v2 溯源块依赖（arch/06 §2.4）：案例窗口、真实交易日、本节回放课件。
  const caseWindows = new Map(stocks.map((stock) => [stock.code, { from: stock.window_start, to: stock.window_end }]))
  const tradingDays = new Map<string, Set<string>>()
  for (const stock of stocks) {
    const days = await quotesRepo.tradingDays(stock.code, stock.window_start, stock.window_end)
    tradingDays.set(stock.code, new Set(days))
  }
  const replayRows = await widgetsRepo.listWidgets(courseId, sectionId)
  const replayCodes = new Map<string, number>()
  for (const row of replayRows) {
    if (row.type !== 'bar-replay-decision' || !row.code) continue
    replayCodes.set(row.code, (replayCodes.get(row.code) ?? 0) + 1)
  }
  const issues = validateDsl(ast, {
    figureIds: new Set(figureRows.map((row) => row.id)),
    units: new Map(
      unitRows.map((row) => [
        row.id,
        { assetId: row.asset_id, startMs: row.start_ms, endMs: row.end_ms },
      ]),
    ),
    stockCodes: new Set(stocks.map((stock) => stock.code)),
    terms,
    caseWindows,
    tradingDays,
    replayCodes,
  })
  if (issues.length > 0) {
    return formatIssues('正文复检拒绝', issues)
  }
  await textbookRepo.saveSectionBody({
    courseId,
    sectionId,
    dslVersion: ast.version,
    body: markdown,
  })
  return null
}

/** 评审放行前的产物齐备硬校验（结构性兜底，防自评漏判）。 */
async function missingProducts(courseId: string, sectionId: string): Promise<string | null> {
  const [counts, section] = await Promise.all([
    sectionProductCounts(courseId, sectionId),
    findSection(courseId, sectionId),
  ])
  const missing: string[] = []
  if (counts.caseStocks < 2) missing.push('案例股不足 2 只')
  if (counts.figures < 1) missing.push('图示 0 张')
  if (section?.body_status !== 'draft') missing.push('正文未落库')
  if (missing.length === 0) return null
  return `产物不齐：${missing.join('、')}——先把缺的产物补齐再提交评审`
}

// ---------------------------------------------------------------- 工具集

/** write_widgets 的描述（导出供范文漂移测试断言「范文确实进了描述」）。 */
export const WRITE_WIDGETS_DESCRIPTION = [
  '写入互动课件（11 类白名单中除 bar-replay-decision 外的 10 类，2~4 份）。动笔前 list_concepts 查术语表（课件里的术语必须出自它）、search_source_units 查 citations、list_figures 查本节已落库图示（image-juxtaposition 的 figureId 只能引用其中的 id）。共同规矩：',
  '- citations 至少 1 个真实素材单元 id；涉及图表的组件（pattern-quiz / kline-annotator / step-reveal / image-juxtaposition）给 generator（uptrend / downtrend / range / uptrend-platform / downtrend-platform）、seed、bars（20~120 根），绝不写 K 线数值——数值由生成器按 seed 复算。',
  '- branching-scenario 是最高频的拒绝来源：next / entryId / optimalPath 只能填本课件 nodes 里已定义的节点 id；选项走到尽头写 JSON null（不带引号）——"null"、"/" 这类字符串不是节点 id，会被当场拒绝。按这个范文的结构写（citations 换成真实单元 id）：',
  BRANCHING_SCENARIO_EXAMPLE_JSON,
  '- 服务端逐条程序证明各组件必带断言（如 mcq-quiz 的 answerUnique/termsInConcepts、kline-annotator 的 trendlineTouches/slopeRange/noBreakBelow、branching-scenario 的 graphAcyclic/allPathsTerminate/optimalPathReachable/feedbackNonEmpty 等），任一条不成立则整批不入库；拒绝原因会指明哪个字段、什么问题、怎么改——按它改，不要瞎试。',
].join('\n')

/** 六个产物工具 + 自拟待办清单 + 取消感知的证据工具。描述承载各产物自己的工艺规矩。 */
export function buildSectionTools(
  ctx: SectionRunContext,
  scope: { threadId: string; runId: string } | null,
): DynamicStructuredTool[] {
  const write = (
    name: string,
    description: string,
    schema: z.ZodType,
    run: (product: unknown) => Promise<string>,
  ): DynamicStructuredTool =>
    new DynamicStructuredTool({
      name,
      description,
      schema: z.object({ product: schema }) as never,
      func: async (input: { product?: unknown }) => {
        if (await ctx.cancelled()) return CANCELED
        try {
          const result = await run(input.product)
          ctx.accept(name)
          return result
        } catch (err) {
          if (err instanceof LlmError) throw err
          return ctx.reject(name, err instanceof Error ? err.message : String(err))
        }
      },
    })

  const writeCaseStocks = write(
    'write_case_stocks',
    '写入本节案例股清单（2–4 只最能支撑教学的 A 股）。每只给：6 位代码、名称、交易所 SH/SZ、K 线周期（1d 日线或 1w 周线）、时间窗 windowStart/windowEnd（YYYY-MM-DD，起 ≤ 止；日线窗口不得早于 2024-03，更早请用 1w）、≤5 个落在窗口内的事件锚点（date + ≤30 字说明，如财报日、行业政策日）。落库成功后服务端自动同步并读回行情（免模型），随后即可用行情类证据工具。',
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
      '写入本节教学图示规格，动笔前先 search_source_units 检索与本节主题相关的证据单元。三路（每节 keyframe ≤6、diagram ≤2、generated ≤2，宁缺毋滥）：',
      '- keyframe 讲师原始画面帧：必带 unitId（search_source_units 返回的 id，不可编造）与 caption；secHint 可选（该单元窗内的秒数，缺省取单元中点）。',
      '- diagram 参数化 SVG 示意图：template 只能是 chip-contrast / chip-horizontal / timeline / stat-inline；params 按工具 schema 的模板形状填——不自造字段名、不把数组写成对象、数字不写成字符串。',
      '- generated 纯装饰图（章节扉页/氛围图）：只给 caption 与 prompt（画面描述），禁止承载任何教学信息或具体数字。',
    ].join('\n'),
    figureSpecProduct(),
    async (product) => {
      const specs = ((product as { figures?: unknown } | null)?.figures ?? []) as FigureSpec[]
      const result = await persistFigures({ courseId: ctx.courseId, sectionId: ctx.sectionId, specs })
      if (result.issues.length > 0) {
        throw new Error(formatIssues('图示复检拒绝', result.issues))
      }
      return `${figureSummary(specs)}已落库`
    },
  )

  const writeReplayWidget = write(
    'write_replay_widget',
    [
      '写入逐根回放课件（type 固定 bar-replay-decision，1~2 份）：学员在真实 K 线上逐根推进，在关键位置做判断，揭晓后市是否验证了他的判断。动笔前 list_case_stocks 查代码/周期/窗口、search_source_units 查证据单元、list_trading_days 查真实交易日、list_concepts 查术语。规矩：',
      '- code/window/period 只能取自 list_case_stocks；citations 至少 1 个真实素材单元 id。',
      '- decisions ≥1 个判断点：atDate 必须是该股真实交易日；correct 必须与某选项的 label 完全一致；判断点日期严格递增；每个判断点之后都要有可揭晓的标注（标注日期不早于判断点日期）。',
      '- annotations ≥1 条：unitId 真实存在、atMs 落在该单元时间窗内、d 落在案例窗内且是真实交易日、label ≤30 字。',
      '- 其余 10 类课件请用 write_widgets，不要混进来。',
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
        throw new Error(formatWidgetIssues('回放课件复检拒绝', result.issues))
      }
      return `回放课件 ${result.persisted} 份已落库`
    },
  )

  const writeWidgets = write(
    'write_widgets',
    WRITE_WIDGETS_DESCRIPTION,
    batchWidgetDraftList,
    async (product) => {
      const result = await persistWidgets({
        courseId: ctx.courseId,
        sectionId: ctx.sectionId,
        drafts: (product as { widgets?: unknown[] } | null)?.widgets ?? [],
        mode: 'batch',
      })
      if (result.issues.length > 0) {
        throw new Error(formatWidgetIssues('课件复检拒绝', result.issues))
      }
      return `课件 ${result.persisted} 份已落库`
    },
  )

  const writeSectionDraft = write(
    'write_section_draft',
    [
      '写入本节教材正文：一篇读得下去的教学长文，1200~3000 字，DSL v2 成篇。结构五段固定：① 概念（先立定义）→ ② 判断依据（怎么判、看什么信号）→ ③ 实例（[[stock:代码|名称]] 锚案例股讲透）→ ④ 检查清单 → ⑤ 常见误用。动笔前 search_source_units 查证据、list_concepts 查术语、list_case_stocks 查案例股、list_figures 查已落库图示。DSL 规矩：',
      '- 事实段必带证据锚 [[unit:素材单元id|标签]]（id 来自 search_source_units，不可编造）。',
      '- 容器块白名单 :::cards :::think :::sidenote :::warn :::board :::bignum :::cmp :::timeline :::figure :::clip；写法首行 `:::指令 属性="值"`、末行 `:::`，正文写在两行之间；配额 think≤3、sidenote≤8、cards≤2、figure≤8、clip≤3。',
      '- :::think / :::warn 必带 title（1~50 字），:::warn 另带 variant（def/rule/misuse/risk 之一），正文 1~500 字；:::sidenote 是术语边注，title 只能用 list_concepts 里的术语（原词）；:::board 必带 unitId。',
      '- JSON 块（:::cards / :::bignum / :::cmp / :::timeline）的 body 是一行 JSON：cards → {"items":[{"num":"1","title":"…","desc":"…"}]}（1~4 条）；bignum → {"items":[{"label":"…","value":"…","note":"…"}]}（1~3 条）；cmp → {"title":"…","left":{"head":"…","items":["…"]},"right":{"head":"…","items":["…"]}}；timeline → {"events":[{"date":"YYYY-MM-DD","title":"…","desc":"…"}]}（3~8 条）。',
      '- :::figure figureId 只能引用 list_figures 返回的 id，caption 必填（1~200 字）；:::clip 只能裁所引素材单元窗内 60s 以内片段（assetId/from/to 秒/unitId/caption 必填）。',
      '- v2 溯源块：:::annotation 老师标注卡——unitId/assetId/code/kind（structure/invalidation/rhythm）/atMs（毫秒，落在该素材单元时间窗内）必填，body 是 JSON {"d":"YYYY-MM-DD","label":"…","quote":"老师原话","glossary":["术语"]}，d 必须是该股案例窗内的真实交易日、glossary 术语出自 list_concepts；:::replay 正文内嵌逐根回放入口——code 与 caption 必填，code 只能取你用 write_replay_widget 已落库课件的 code（没有回放课件就别写 :::replay）。',
      '- 全过校验才整体落库，任一容器块/锚点不合法都会被整体拒绝并指名问题。',
    ].join('\n'),
    sectionDraftProduct,
    async (product) => {
      const markdown = (product as { markdown?: unknown } | null)?.markdown
      if (typeof markdown !== 'string' || markdown.trim() === '') {
        throw new Error('正文复检拒绝：产物缺少 markdown 字段')
      }
      const rejected = await recheckSectionDraft(ctx.courseId, ctx.sectionId, markdown)
      if (rejected) throw new Error(rejected)
      return `正文 ${markdown.length} 字已落库`
    },
  )

  const submitReview = write(
    'submit_review',
    '提交本节评审结论（最后一个动作）：verdict=pass 表示全部产物自审通过；needs_work 表示发现问题，需先修复对应产物再重新提交。pass 时服务端会硬校验产物齐备（案例股≥2、图示≥1、正文已落库），不齐会被拒绝。',
    reviewProduct,
    async (product) => {
      const { verdict, notes } = (product ?? {}) as { verdict?: string; notes?: string }
      if (verdict !== 'pass') {
        // 走拒绝计数：评审连着 needs_work 也受三连拒上限约束（拒绝≤3 红线不分工具）。
        throw new Error(
          `评审结论 needs_work${notes ? `：${notes}` : ''}——请修复问题产物后重新 submit_review`,
        )
      }
      const missing = await missingProducts(ctx.courseId, ctx.sectionId)
      if (missing) throw new Error(`评审放行拒绝：${missing}`)
      await completeSectionRun(ctx.courseId, ctx.sectionId, 'pass')
      return 'ok'
    },
  )

  // 证据工具包一层取消检查（只读、快，但行情读回等也可能久）——停止请求尽早生效。
  const guardedEvidence = evidenceTools(ctx.courseId, ctx.sectionId).map(
    (tool) =>
      new DynamicStructuredTool({
        name: tool.name,
        description: tool.description,
        schema: tool.schema as never,
        func: async (input: unknown) => {
          if (await ctx.cancelled()) return CANCELED
          return tool.invoke(input as never)
        },
      }),
  )

  // 自拟待办清单（arch/08 §4.2）：模型动手前按任务推导 todo，plan/plan_item 事件
  // 直接落线程——func 内先写，天然早于本工具自己的 tool_call 事件（迭代边界才 flush）。
  // 无课程线程时（过程可见缺席）只回执不落事件，不打断模型流程。
  const todoWrite = new DynamicStructuredTool({
    name: 'todo_write',
    description:
      '制定/更新本节的待办清单（动手前先调用一次：把完成本节要做的工序写成 3~8 条待办，正在做的那条标 doing、其余 pending；全部做完后再调用一次把它们全部标 done）。清单由你按本节任务自行推导，不是固定模板——有回放课件就列上，行情源不可用跳过的工序不要列。',
    schema: z.object({
      items: z
        .array(
          z.object({
            content: z.string().min(1).max(200).describe('待办内容（教师可读的人话工序名）'),
            status: z.enum(['pending', 'doing', 'done']).describe('pending 未开始 / doing 进行中 / done 已完成'),
          }),
        )
        .min(1)
        .max(12),
    }) as never,
    func: async (input: unknown) => {
      const items = ((input as { items?: unknown } | null)?.items ?? []) as { content: string; status: string }[]
      if (scope) {
        try {
          await insertEvent(
            scope.threadId,
            AGENT_EVENT_KIND.plan,
            { title: null, items: items.map((item, index) => ({ id: `item-${index}`, label: item.content })) },
            { runId: scope.runId },
          )
          for (const [index, item] of items.entries()) {
            if (item.status === 'pending') continue
            await insertEvent(
              scope.threadId,
              AGENT_EVENT_KIND.planItem,
              { itemId: `item-${index}`, state: item.status === 'done' ? 'done' : 'active' },
              { runId: scope.runId },
            )
          }
        } catch {
          // 过程可见不参与业务判定：事件写失败不炸工具。
        }
      }
      return '执行计划已展示给教师。'
    },
  })

  return [
    todoWrite,
    writeCaseStocks,
    writeFigureSpec,
    writeReplayWidget,
    writeWidgets,
    writeSectionDraft,
    submitReview,
    ...guardedEvidence,
  ]
}
