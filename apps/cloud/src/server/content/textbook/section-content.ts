import 'server-only'
import { createHash } from 'node:crypto'
import {
  DSL_VERSION,
  widgetSpec,
  type FigureView,
  type KlineBar,
  type SectionContentView,
  type SourceUnitView,
  type SessionUser,
  type StudentFigure,
  type WidgetSpec,
  type WidgetView,
} from '@trend-suite/contracts'
import { loadDeckView } from '@/server/content/deck/service'
import { getCourseForUser } from '@/server/content/service'
import { listConceptRows } from '@/server/content/plans/repo'
import * as quotesRepo from '@/server/content/quotes/repo'
import * as widgetsRepo from '@/server/content/widgets/repo'
import { notFound } from '@/server/lib/http'
import { signFrameUrl } from '@/server/pipeline/processing/frame-url'
import { listSourceUnitsByCourse, type SourceUnitRow } from '@/server/pipeline/processing/repo'
import { collectUnitRefs, parseDsl } from '@trend-suite/dsl'
import { signFigureUrl } from './figure-url'
import * as repo from './repo'

/**
 * 节教材内容视图（迭代 6）：正文 DSL 原文 + 五路图示（带签名 URL）+
 * 被正文引用的 source units 内联展开 + 案例股清单——管理台预览单次取全，
 * 锚点回溯不出二次请求（arch/06 §1 渲染同源：学员端后续复用同一组件）。
 */

/** 正文 sha256：轻量编辑的乐观锁基线（T17，baseHash 与此比对）；无正文为 null。 */
export function bodyHashOf(body: string | null): string | null {
  return body === null ? null : createHash('sha256').update(body).digest('hex')
}

/**
 * 图示行 → 视图：keyframe 走帧签名，generated / uploaded 走图示媒体签名
 * （须有落盘文件才签发——FIGURE 读路由只服务带 path 的行）；diagram / svg 内联。
 */
export function toFigureView(row: repo.FigureRow): FigureView {
  return {
    id: row.id,
    sectionId: row.section_id,
    kind: row.kind,
    caption: row.caption,
    unitId: row.unit_id,
    assetId: row.asset_id,
    sec: row.sec,
    template: (row.template as FigureView['template']) ?? null,
    params: row.params,
    svg: row.svg,
    url:
      row.kind === 'keyframe' && row.asset_id && row.frame_id
        ? signFrameUrl({ assetId: row.asset_id, frameId: row.frame_id })
        : (row.kind === 'generated' || row.kind === 'uploaded') && row.path !== null
          ? signFigureUrl({ figureId: row.id })
          : null,
    prompt: row.prompt,
  }
}

/**
 * 学员节视图的图示投影（单一出口）：与预览 `toFigureView` 同源，只保留学员端
 * 渲染所需字段；发布终检与读路由都走这里，不再另写一套 SQL 投影。
 */
export function toStudentFigure(row: repo.FigureRow): StudentFigure {
  const view = toFigureView(row)
  return {
    id: view.id,
    url: view.url,
    svg: view.kind === 'diagram' || view.kind === 'svg' ? view.svg : null,
    alt: view.caption,
    caption: view.caption,
  }
}

export async function getSectionContent(
  user: SessionUser,
  courseId: string,
  sectionId: string,
): Promise<{ content: SectionContentView }> {
  const course = await getCourseForUser(user, courseId)

  const section = await repo.findSectionContent(courseId, sectionId)
  if (!section) throw notFound('节不存在')

  if (section.body_format === 'deck') {
    // 页版节（arch/06 §14）：整页现场装配，正文 / 图示 / 课件清单都不适用。
    const [deck, stocks] = await Promise.all([
      section.deck_html === null
        ? Promise.resolve(null)
        : loadDeckView({
            courseId,
            sectionId,
            html: section.deck_html,
            sectionTitle: section.title,
            courseTitle: course.title,
          }),
      quotesRepo.listCaseStocks(courseId, sectionId),
    ])
    return {
      content: {
        courseId,
        sectionId,
        title: section.title,
        theme: course.theme,
        dslVersion: null,
        body: null,
        bodyHash: null,
        bodyStatus: section.body_status,
        format: 'deck',
        deck: deck?.view ?? null,
        figures: [],
        units: [],
        widgets: [],
        caseStocks: toCaseStockViews(stocks),
      },
    }
  }

  const figures = await repo.listFigures(courseId, sectionId)
  const body = section.body
  const unitIds = body ? safeUnitRefs(body, section.dsl_version ?? DSL_VERSION) : []
  const unitRows = await loadUnitsByIds(courseId, unitIds)
  const assetsHls = await repo.listAssetsHlsByIds([
    ...new Set([...unitRows.values()].map((row) => row.asset_id)),
  ])
  const stocks = await quotesRepo.listCaseStocks(courseId, sectionId)
  const widgets = await loadWidgets(courseId, sectionId, stocks)

  const unitViews: SourceUnitView[] = unitIds.flatMap((unitId): SourceUnitView[] => {
    const row = unitRows.get(unitId)
    if (!row) return []
    const extra = (row.extra ?? {}) as {
      chartType?: unknown
      teachingPoints?: unknown
      frameIds?: unknown
    }
    return [
      {
        id: row.id,
        assetId: row.asset_id,
        startMs: row.start_ms,
        endMs: row.end_ms,
        text: row.text,
        visualDesc: row.visual_desc,
        chartType: typeof extra.chartType === 'string' ? extra.chartType : null,
        teachingPoints: Array.isArray(extra.teachingPoints)
          ? extra.teachingPoints.filter((p): p is string => typeof p === 'string')
          : [],
        frameIds: Array.isArray(extra.frameIds)
          ? extra.frameIds.filter((id): id is string => typeof id === 'string')
          : [],
        playable: assetsHls.get(row.asset_id) ?? false,
      },
    ]
  })

  return {
    content: {
      courseId,
      sectionId,
      title: section.title,
      theme: course.theme,
      dslVersion: section.dsl_version,
      body: section.body,
      bodyHash: bodyHashOf(section.body),
      bodyStatus: section.body_status,
      format: 'dsl',
      deck: null,
      figures: figures.map(toFigureView),
      units: unitViews,
      widgets,
      caseStocks: toCaseStockViews(stocks),
    },
  }
}

function toCaseStockViews(stocks: quotesRepo.CaseStockRow[]) {
  return stocks.map((stock) => ({
    id: stock.id,
    code: stock.code,
    name: stock.name,
    exchange: stock.exchange,
    period: stock.period,
    windowStart: stock.window_start,
    windowEnd: stock.window_end,
    events: stock.events,
    notes: stock.notes,
  }))
}

async function loadUnitsByIds(
  courseId: string,
  unitIds: string[],
): Promise<Map<string, SourceUnitRow>> {
  if (unitIds.length === 0) return new Map()
  const rows = await listSourceUnitsByCourse(courseId)
  const wanted = new Set(unitIds)
  return new Map(rows.filter((row) => wanted.has(row.id)).map((row) => [row.id, row]))
}

/** 语法错的正文不炸掉整个内容视图——单元引用取空，渲染层自己报「正文解析失败」。 */
function safeUnitRefs(body: string, version: number): string[] {
  try {
    return collectUnitRefs(parseDsl(body, version))
  } catch {
    return []
  }
}

/**
 * 学员端按节取课件视图（与预览同源，arch/06 §9）：回放行情按本节案例股窗口取，
 * 作答判据只在插件本机判——云端只下发 spec + 断言证明 + 行情。
 */
export async function loadSectionWidgets(courseId: string, sectionId: string): Promise<WidgetView[]> {
  const stocks = await quotesRepo.listCaseStocks(courseId, sectionId)
  return loadWidgets(courseId, sectionId, stocks)
}

/**
 * 本节课件视图（迭代 7）：spec + 断言证明记录；回放课件另带真实行情 bars
 * （arch/06 §9：bars 不入 spec，由宿主按 §5 取——行情回填会漂移的是行情不是课件）。
 */
async function loadWidgets(
  courseId: string,
  sectionId: string,
  stocks: quotesRepo.CaseStockRow[],
): Promise<WidgetView[]> {
  const rows = await widgetsRepo.listWidgets(courseId, sectionId)
  if (rows.length === 0) return []
  const proofs = await widgetsRepo.listValidations(rows.map((row) => row.id))
  const proofsByWidget = new Map<string, typeof proofs>()
  for (const proof of proofs) {
    const list = proofsByWidget.get(proof.widget_id) ?? []
    list.push(proof)
    proofsByWidget.set(proof.widget_id, list)
  }

  const views: WidgetView[] = []
  for (const row of rows) {
    const parsed = widgetSpec.safeParse(row.spec)
    if (!parsed.success) continue
    const spec: WidgetSpec = parsed.data
    const bars = spec.type === 'bar-replay-decision' ? await replayBars(spec, stocks) : undefined
    const stockBars = spec.type === 'interactive-artifact' ? await artifactStockBars(spec, stocks) : undefined
    views.push({
      id: row.id,
      sectionId: row.section_id,
      type: row.type,
      code: row.code,
      specVersion: row.spec_version,
      version: row.version,
      spec,
      assertions: (proofsByWidget.get(row.id) ?? []).map((proof) => ({
        name: proof.assertion,
        status: proof.status,
        detail: proof.detail,
      })),
      citations: spec.citations,
      ...(bars ? { bars } : {}),
      ...(stockBars && stockBars.length > 0 ? { stockBars } : {}),
    })
  }
  return views
}

/** 回放课件的真实 bars：按 spec 声明的周期与案例股窗口取（无行情 → 空，渲染层降级）。 */
async function replayBars(
  spec: Extract<WidgetSpec, { type: 'bar-replay-decision' }>,
  stocks: quotesRepo.CaseStockRow[],
): Promise<KlineBar[]> {
  const stock = stocks.find((row) => row.code === spec.code)
  const period = spec.period ?? stock?.period ?? '1d'
  const from = stock && stock.window_start > spec.window.from ? stock.window_start : spec.window.from
  const to = stock && stock.window_end < spec.window.to ? stock.window_end : spec.window.to
  if (from > to) return []
  const rows = await quotesRepo.barsFor(spec.code, period, from, to)
  return rows.map((row) => ({ d: row.d, o: row.o, h: row.h, l: row.l, c: row.c, v: row.v }))
}

/**
 * 互动实验引用的真实行情（arch/06 §11.1 事实接地）：按 spec.stockCodes 从本节案例股
 * 窗口取，经 __COURSEWARE__ 只读桥注入沙箱——spec 里没有任何数值。
 */
async function artifactStockBars(
  spec: Extract<WidgetSpec, { type: 'interactive-artifact' }>,
  stocks: quotesRepo.CaseStockRow[],
): Promise<NonNullable<WidgetView['stockBars']>> {
  const out: NonNullable<WidgetView['stockBars']> = []
  for (const code of spec.stockCodes ?? []) {
    const stock = stocks.find((row) => row.code === code)
    if (!stock) continue
    const rows = await quotesRepo.barsFor(code, stock.period, stock.window_start, stock.window_end)
    out.push({
      code,
      ...(stock.name ? { name: stock.name } : {}),
      bars: rows.map((row) => ({ d: row.d, o: row.o, h: row.h, l: row.l, c: row.c, v: row.v })),
    })
  }
  return out
}

/** 概念词表（name + aliases 原样），正文校验器注入用。 */
export async function conceptTerms(courseId: string): Promise<string[]> {
  const rows = await listConceptRows(courseId)
  return rows.flatMap((row) => [row.name, ...(row.aliases ?? [])])
}
