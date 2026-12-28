import 'server-only'
import type { DynamicStructuredTool } from '@langchain/core/tools'
import {
  atr,
  classifyShape,
  generateBars,
  GENERATOR_BARS_MAX,
  GENERATOR_BARS_MIN,
  GENERATOR_SEED_MAX,
  GENERATORS,
  nearestId,
} from '@trend-suite/contracts'
import { z } from 'zod/v4'
import * as figuresRepo from '@/server/content/textbook/repo'
import { listConceptRows } from '@/server/content/plans/repo'
import { unitFactsOf } from '@/server/content/plans/planning'
import * as quotesRepo from '@/server/content/quotes/repo'
import * as widgetsRepo from '@/server/content/widgets/repo'
import {
  findSourceUnitVisibleToCourse,
  listSourceUnitsByCourse,
  type SourceUnitRow,
} from '@/server/pipeline/processing/repo'
import { promptText } from '@/server/prompts/catalog'
import { getSkillRegistry } from '@/server/skills/registry'
import {
  coerceToSchema,
  collectSchemaIssues,
  createDeferredTool,
  formatSchemaIssues,
  needsUnitCandidates,
  withNearestUnitIds,
} from './schema-errors'

/**
 * 生产 agent 的只读证据工具（arch/05 §8 先查再动笔）：图示与正文步动笔前
 * 检索素材单元、概念表、案例股清单与已落库图示——不提供任何写入面，
 * 产物仍只能经 write_step_output 单口出。迭代 7 起课件步也用它：
 * 真实交易日（回放课件的接地要求）与已落库课件清单。
 * 工艺技能包（server/skills）也走这里：read_skill 按 id 读技能正文——教材文风 /
 * 图示选用 / 互动课件三块工艺标准不再常驻系统提示词，写对应产物前按需查阅。
 *
 * 取消检查与形状校验都在工具 func 内做（经节运行守卫）：schema 不过同样走
 * 统一拒绝计数——照常发 on_tool_start/end 回调，不再有零回调的「隐形」失败。
 */

/** 证据工具与产物工具共用的节运行守卫（SectionRunContext 的结构子集，免循环引用）。 */
export type SectionGuard = {
  cancelled(): Promise<boolean>
  /** codes 是遥测码（schema 失败传 `schema:<issue.code>`）；缺省按原因串结构归类。 */
  reject(tool: string, reason: string, codes?: readonly string[]): string
  recordCoercion?(tool: string): void
  /** 可选：工具实际执行计数（遥测分母）。 */
  recordCall?(tool: string): void
  /** 可选：本课程真实素材单元 id 候选（su_ id 写错时给最近似提示）。 */
  unitIdCandidates?(): Promise<readonly string[]>
}

const CANCELED = promptText('production.tool.canceled')

/** 检索结果里的摘录长度（要全文用 read_source_unit）。 */
const SEARCH_EXCERPT_CHARS = 800
/** read_source_unit 单次返回的转写全文窗口（字符）。 */
const READ_UNIT_DEFAULT_CHARS = 2000
const READ_UNIT_MAX_CHARS = 4000
const READ_UNIT_MIN_CHARS = 200
const SEARCH_FRAME_MAX = 3

/** 单元的教学事实（检索 / 通读共用形状）。 */
function unitFacts(row: SourceUnitRow) {
  const facts = unitFactsOf(row.extra)
  return {
    teachingPoints: facts.teachingPoints,
    visualDesc: row.visual_desc,
    chartType: facts.chartType,
    frameIds: facts.frameIds.slice(0, SEARCH_FRAME_MAX),
  }
}

export function evidenceTools(
  courseId: string,
  sectionId: string,
  guard: SectionGuard,
): DynamicStructuredTool[] {
  const read = <S extends z.ZodType>(
    name: string,
    description: string,
    schema: S,
    impl: (input: z.output<S>) => Promise<string>,
  ): DynamicStructuredTool =>
    createDeferredTool({
      name,
      description,
      schema,
      func: async (raw) => {
        if (await guard.cancelled()) return CANCELED
        guard.recordCall?.(name)
        const coerced = coerceToSchema(raw, schema)
        if (coerced.coerced) guard.recordCoercion?.(name)
        const parsed = schema.safeParse(coerced.value)
        if (!parsed.success) {
          const issues = collectSchemaIssues(parsed.error, coerced.value, schema)
          const unitIds =
            needsUnitCandidates(issues) && guard.unitIdCandidates ? await guard.unitIdCandidates() : []
          return guard.reject(
            name,
            formatSchemaIssues(withNearestUnitIds(issues, unitIds)),
            issues.map((issue) => `schema:${issue.code}`),
          )
        }
        return impl(parsed.data)
      },
    })

  const searchSourceUnits = read(
    'search_source_units',
    '按关键词检索本课程的素材证据单元（讲师转写原话、教学要点与画面描述）。返回 id、素材 id、时间窗（毫秒）、教学要点、画面（图表类型与描述）、关键帧 id、转写摘录——摘录不够读时用 read_source_unit 通读全文。写图示/正文前用它找到可引用的 unitId。',
    z.object({
      query: z.string().min(1).describe('关键词（转写原话、教学要点或画面内容）'),
      limit: z.number().int().min(1).max(20).default(8),
    }),
    async (input) => {
      const rows = await listSourceUnitsByCourse(courseId)
      const query = input.query.trim()
      const hits = rows
        .filter((row) => row.text.includes(query) || (row.visual_desc ?? '').includes(query))
        .slice(0, input.limit ?? 8)
        .map((row) => ({
          id: row.id,
          assetId: row.asset_id,
          startMs: row.start_ms,
          endMs: row.end_ms,
          ...unitFacts(row),
          excerpt: row.text.slice(0, SEARCH_EXCERPT_CHARS),
        }))
      return JSON.stringify(hits)
    },
  )

  const readSourceUnit = read(
    'read_source_unit',
    '通读一个素材证据单元的转写全文（按字符窗口分页：offset 起步、limit 取长，nextOffset 为 null 表示读完）。附带该单元的教学要点、画面描述与关键帧 id。简报里绑定的单元要写进正文前，用它读全原话，别只靠摘录猜。',
    z.object({
      unitId: z.string().min(1).describe('证据单元 id（简报或 search_source_units 给出的 id）'),
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(READ_UNIT_MIN_CHARS).max(READ_UNIT_MAX_CHARS).default(READ_UNIT_DEFAULT_CHARS),
    }),
    async (input) => {
      const row = await findSourceUnitVisibleToCourse(courseId, input.unitId)
      if (!row) {
        const candidates = guard.unitIdCandidates ? await guard.unitIdCandidates() : []
        const nearest = nearestId(candidates, input.unitId)
        return JSON.stringify({
          unitId: input.unitId,
          found: false,
          note: nearest
            ? `单元不存在或不属于本课程可见素材——是否想写 ${nearest}？用简报或 search_source_units 里的 id`
            : '单元不存在或不属于本课程可见素材——用简报或 search_source_units 里的 id',
        })
      }
      const offset = Math.min(input.offset, row.text.length)
      const text = row.text.slice(offset, offset + input.limit)
      const nextOffset = offset + text.length < row.text.length ? offset + text.length : null
      return JSON.stringify({
        id: row.id,
        assetId: row.asset_id,
        startMs: row.start_ms,
        endMs: row.end_ms,
        ...unitFacts(row),
        total: row.text.length,
        offset,
        nextOffset,
        text,
      })
    },
  )

  const listConcepts = read(
    'list_concepts',
    '列出本课程概念表（术语、别名、定义）。术语边注 :::sidenote 优先用这里面的术语；正文 :::annotation 的 glossary 与选择题/术语卡/清单的 conceptRef 须出自概念表。',
    z.object({}),
    async () => {
      const rows = await listConceptRows(courseId)
      return JSON.stringify(
        rows.map((row) => ({ name: row.name, aliases: row.aliases, definition: row.definition })),
      )
    },
  )

  const listCaseStocks = read(
    'list_case_stocks',
    '列出本节的案例股清单（代码/名称/周期/窗口）。个股锚 [[stock:code|…]] 只能引用这里面的代码。',
    z.object({}),
    async () => {
      const rows = await quotesRepo.listCaseStocks(courseId, sectionId)
      return JSON.stringify(
        rows.map((row) => ({
          code: row.code,
          name: row.name,
          exchange: row.exchange,
          period: row.period,
          windowStart: row.window_start,
          windowEnd: row.window_end,
        })),
      )
    },
  )

  const listFiguresTool = read(
    'list_figures',
    '列出本节已落库的图示（figureId/kind/caption）。正文 :::figure 块的 figureId 只能引用这里面的 id——先写图示步才有 id 可引。',
    z.object({}),
    async () => {
      const rows = await figuresRepo.listFigures(courseId, sectionId)
      return JSON.stringify(
        rows.map((row) => ({
          figureId: row.id,
          kind: row.kind,
          caption: row.caption,
          unitId: row.unit_id,
          sec: row.sec,
        })),
      )
    },
  )

  const listWidgetsTool = read(
    'list_widgets',
    '列出本节已落库的课件（type/code/version，互动实验另带 title）。回放课件（bar-replay-decision）按 code 定位，正文 :::replay 只能引用这里出现的 code；互动实验（interactive-artifact）的覆盖 key 也在 code 字段——write_interactive_artifact 同 key 重交即覆盖、不占配额，正文 :::lab key= 只能引用这里出现的 key。',
    z.object({}),
    async () => {
      const rows = await widgetsRepo.listWidgets(courseId, sectionId)
      return JSON.stringify(
        rows.map((row) => ({
          type: row.type,
          code: row.code,
          version: row.version,
          ...(row.type === 'interactive-artifact' && typeof row.spec.title === 'string'
            ? { title: row.spec.title }
            : {}),
        })),
      )
    },
  )

  const listTradingDays = read(
    'list_trading_days',
    '列出某只股票在日期区间内的真实交易日（YYYY-MM-DD）。回放课件的标注日与判断点日必须是真实交易日，先查它。',
    z.object({
      code: z.string().regex(/^\d{6}$/),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    async (input) => {
      const days = await quotesRepo.tradingDays(input.code, input.from, input.to)
      return JSON.stringify(days)
    },
  )

  const previewCaseBars = read(
    'preview_case_bars',
    '查看本节案例股的真实 K 线（逐根 i / 日期 d / 收盘 c / 最高 h / 最低 l / 成交量 v / ma60，数值保留 4 位小数）。缺省返回该标的在案例股清单里的周期与整窗；可传 period / from / to 收窄，超出窗口会裁到窗口内；ma60 按整窗收盘算好再截取（不足 60 根为 null，周线的 ma60 即 60 周均线）。写回放课件前核对判断点前后真实走势与 M60 相对位置；判断点题设、正确项与 revealText 的行情描述以此为准。',
    z.object({
      code: z.string().regex(/^\d{6}$/).describe('6 位股票代码（list_case_stocks 里的代码）'),
      period: z.enum(['1d', '1w']).optional().describe('K 线周期，缺省用案例股清单里的周期'),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('起始日期 YYYY-MM-DD，缺省用窗口起点'),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('结束日期 YYYY-MM-DD，缺省用窗口终点'),
    }),
    async (input) => {
      const stocks = await quotesRepo.listCaseStocks(courseId, sectionId)
      const stock = stocks.find((row) => row.code === input.code)
      if (!stock) {
        return JSON.stringify({
          code: input.code,
          found: false,
          note:
            stocks.length > 0
              ? `本节案例股清单里没有 ${input.code}——可用代码：${stocks.map((row) => row.code).join('、')}`
              : '本节还没有案例股清单——先调用 write_case_stocks 落库',
        })
      }
      const period = input.period ?? stock.period
      const from = input.from && input.from > stock.window_start ? input.from : stock.window_start
      const to = input.to && input.to < stock.window_end ? input.to : stock.window_end
      if (from > to) {
        return JSON.stringify({
          code: stock.code,
          found: true,
          period,
          from,
          to,
          bars: [],
          note: '区间落在案例股窗口之外——from 晚于窗口终点或 to 早于窗口起点',
        })
      }
      const all = await quotesRepo.barsFor(stock.code, period, stock.window_start, stock.window_end)
      const mas = ma60Series(all.map((row) => row.c))
      const bars = all
        .map((row, idx) => ({ row, ma60: mas[idx] ?? null }))
        .filter(({ row }) => row.d >= from && row.d <= to)
        .map(({ row, ma60 }, i) => ({
          i,
          d: row.d,
          c: round4(row.c),
          h: round4(row.h),
          l: round4(row.l),
          v: row.v,
          ma60,
        }))
      return JSON.stringify({ code: stock.code, name: stock.name, found: true, period, from, to, bars })
    },
  )

  const previewKline = read(
    'preview_kline',
    '按 generator + seed + bars 确定性复算 K 线（只读、可重复）：返回 shape（形态归类）、atr、breakTolerance（noBreakBelow 的容差 = 0.5×atr）与逐根 idx / 收盘 c / 最高 h / 最低 l（下标 0 起）。写 kline-annotator / step-reveal / pattern-quiz / image-juxtaposition 的生成器 K 线前先调它看清走势，再定趋势线锚点 startIdx/endIdx、标注 idx 与步骤窗口——断言按同一份生成器复算结果判定，不要盲填。',
    z.object({
      generator: z.enum(GENERATORS).describe('K 线形态'),
      seed: z
        .number()
        .int()
        .min(0)
        .max(GENERATOR_SEED_MAX - 1)
        .describe(`随机种子（整数 0~${GENERATOR_SEED_MAX - 1}）`),
      bars: z
        .number()
        .int()
        .min(GENERATOR_BARS_MIN)
        .max(GENERATOR_BARS_MAX)
        .describe(`K 线根数（${GENERATOR_BARS_MIN}~${GENERATOR_BARS_MAX}）`),
    }),
    async (input) => {
      const bars = generateBars(input.generator, input.seed, input.bars)
      const range = atr(bars)
      return JSON.stringify({
        generator: input.generator,
        seed: input.seed,
        bars: input.bars,
        shape: classifyShape(bars),
        atr: round4(range),
        breakTolerance: round4(0.5 * range),
        series: bars.map((bar, idx) => ({ idx, c: bar.c, h: bar.h, l: bar.l })),
      })
    },
  )

  // 技能包随镜像构建、CI 已校验；这里仍先行扫描一次，坏包在节开跑时就报出来。
  const registry = getSkillRegistry()

  const readSkill = read(
    'read_skill',
    '按 id 读工艺技能正文（系统提示词的「技能菜单」列出全部技能与适用时机）：写正文前读 section-style、写图示前读 section-figures、写课件前读 section-interactives。可选 reference 读包内引用文件（references/*.md）。未知 id 会列出可用技能。',
    z.object({
      id: z.string().min(1).max(64).describe('技能 id（如 section-style）'),
      reference: z.string().min(1).max(128).optional().describe('可选：技能包内的引用文件名（references/*.md）'),
    }),
    async (input) => {
      try {
        if (input.reference) {
          return `〔技能 ${input.id} / references/${input.reference}〕\n${registry.reference(input.id, input.reference)}`
        }
        const doc = registry.read(input.id)
        const refs =
          doc.references.length > 0
            ? `\n\n〔引用文件：${doc.references.map((name) => `references/${name}`).join('、')}——需要细节时 read_skill 传 reference 读取〕`
            : ''
        return `〔技能 ${doc.id}〕\n${doc.body}${refs}`
      } catch (err) {
        return err instanceof Error ? err.message : String(err)
      }
    },
  )

  return [
    searchSourceUnits,
    readSourceUnit,
    listConcepts,
    listCaseStocks,
    listFiguresTool,
    listWidgetsTool,
    listTradingDays,
    previewCaseBars,
    previewKline,
    readSkill,
  ]
}

/** 最近 60 根收盘的简单移动平均（不足 60 根为 null；周线收盘即 60 周均线）。 */
export function ma60Series(closes: number[]): (number | null)[] {
  const out: (number | null)[] = []
  let sum = 0
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i]!
    if (i >= 60) sum -= closes[i - 60]!
    out.push(i >= 59 ? round4(sum / 60) : null)
  }
  return out
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000
}
