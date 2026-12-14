import 'server-only'
import type { DynamicStructuredTool } from '@langchain/core/tools'
import { z } from 'zod/v4'
import * as figuresRepo from '@/server/content/textbook/repo'
import { listConceptRows } from '@/server/content/plans/repo'
import * as quotesRepo from '@/server/content/quotes/repo'
import * as widgetsRepo from '@/server/content/widgets/repo'
import { listSourceUnitsByCourse } from '@/server/pipeline/processing/repo'
import { promptText } from '@/server/prompts/catalog'
import { coerceToSchema, createDeferredTool, formatSchemaError } from './schema-errors'

/**
 * 生产 agent 的只读证据工具（arch/05 §8 先查再动笔）：图示与正文步动笔前
 * 检索素材单元、概念表、案例股清单与已落库图示——不提供任何写入面，
 * 产物仍只能经 write_step_output 单口出。迭代 7 起课件步也用它：
 * 真实交易日（回放课件的接地要求）与已落库课件清单。
 *
 * 取消检查与形状校验都在工具 func 内做（经节运行守卫）：schema 不过同样走
 * 统一拒绝计数——照常发 on_tool_start/end 回调，不再有零回调的「隐形」失败。
 */

/** 证据工具与产物工具共用的节运行守卫（SectionRunContext 的结构子集，免循环引用）。 */
export type SectionGuard = {
  cancelled(): Promise<boolean>
  reject(tool: string, reason: string): string
  recordCoercion?(tool: string): void
}

const CANCELED = promptText('production.tool.canceled')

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
        const coerced = coerceToSchema(raw, schema)
        if (coerced.coerced) guard.recordCoercion?.(name)
        const parsed = schema.safeParse(coerced.value)
        if (!parsed.success) return guard.reject(name, formatSchemaError(parsed.error, coerced.value, schema))
        return impl(parsed.data)
      },
    })

  const searchSourceUnits = read(
    'search_source_units',
    '按关键词检索本课程的素材证据单元（讲师转写原话与画面描述）。返回 id、素材 id、时间窗（毫秒）、转写文字、画面描述。写图示/正文前先用它找到可引用的 unitId。',
    z.object({
      query: z.string().min(1).describe('关键词（转写原话或画面内容）'),
      limit: z.number().int().min(1).max(20).default(8),
    }),
    async (input) => {
      const rows = await listSourceUnitsByCourse(courseId)
      const query = input.query.trim()
      const hits = rows
        .filter(
          (row) => row.text.includes(query) || (row.visual_desc ?? '').includes(query),
        )
        .slice(0, input.limit ?? 8)
        .map((row) => ({
          id: row.id,
          assetId: row.asset_id,
          startMs: row.start_ms,
          endMs: row.end_ms,
          text: row.text.slice(0, 400),
          visualDesc: row.visual_desc,
        }))
      return JSON.stringify(hits)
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
    '列出本节已落库的课件（type/code/version，互动实验另带 title）。回放课件（bar-replay-decision）按 code 定位，正文 :::replay 只能引用这里出现的 code；互动实验（interactive-artifact）的覆盖 key 也在 code 字段——write_interactive_artifact 同 key 重交即覆盖、不占配额。',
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

  return [searchSourceUnits, listConcepts, listCaseStocks, listFiguresTool, listWidgetsTool, listTradingDays]
}
