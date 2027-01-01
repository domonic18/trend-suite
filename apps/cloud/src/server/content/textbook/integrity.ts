import 'server-only'
import { createHash } from 'node:crypto'
import {
  DSL_VERSION,
  missingRequiredAssertions,
  studentFigure,
  widgetSpec,
  type CourseReadiness,
  type DslAst,
  type ReadinessGate,
  type ReadinessGateState,
  type ReadinessIssue,
} from '@trend-suite/contracts'
import { parseDsl, structuralProfile, type StructuralProfile } from '@trend-suite/dsl'
import { listSourceUnitsByCourse } from '@/server/pipeline/processing/repo'
import { deckProfileOf } from '@/server/content/deck/projection'
import { formatDeckProblems, sanitizeDeckFragment } from '@/server/content/deck/sanitizer'
import { listSectionFrames } from '@/server/content/deck/frames'
import * as quotesRepo from '@/server/content/quotes/repo'
import * as widgetsRepo from '@/server/content/widgets/repo'
import { approvalStateOf } from '@/server/content/publish/approval'
import * as publishRepo from '@/server/content/publish/repo'
import * as textbookRepo from './repo'
import { toStudentFigure } from './section-content'
import { loadValidatorBundle } from './validator-deps'
import { validateDsl, type ValidatorDeps } from './validator'

/**
 * 内容完整性：一份实现，三处共用（arch/05 §12）——编辑保存拦截、就绪度展示、
 * 发布终检都调 `checkSectionIntegrity`（纯函数）。内容 = `validateDsl` 的全部
 * 校验码 + 课件必需要断言的 pass 证明行检查 + 图示投影到学员视图的契约校验；
 * 门禁只是呈现层分组（`gateOfIssue`）。
 */

const GATES: readonly ReadinessGate[] = [
  'figure_unresolved',
  'widget_unproven',
  'clip_invalid',
  'annotation_unresolved',
  'replay_unproven',
  'other',
]

/** 校验码 → 门禁（arch/05 §12 映射表；配额、锚引用等其余问题归 other）。 */
export function gateOfIssue(code: ReadinessIssue['code']): ReadinessGate {
  if (code === 'widget_unproven') return 'widget_unproven'
  if (code.startsWith('figure_')) return 'figure_unresolved'
  if (code.startsWith('clip_')) return 'clip_invalid'
  if (code.startsWith('annotation_')) return 'annotation_unresolved'
  if (code.startsWith('replay_')) return 'replay_unproven'
  return 'other'
}

/** 一节的问题清单按门禁归组；节的 ok 当且仅当问题清单为空。 */
export function gatesOfIssues(issues: ReadinessIssue[]): ReadinessGateState[] {
  return GATES.map((gate) => {
    const own = issues.filter((issue) => gateOfIssue(issue.code) === gate)
    return { gate, ok: own.length === 0, issues: own }
  })
}

/**
 * 节内容完整性（纯函数）：正文语义校验 + 课件断言证明检查 + 图示学员视图投影检查。
 * 必需要断言（spec.assertions 声明的 + 该类型 REQUIRED_ASSERTIONS 缺省的）没有
 * pass 证明行即 widget_unproven（附 widgetIds）；图示投影后不符合学员端
 * `studentFigure` 契约（缺可渲染媒体 / 说明文字）即 figure_unrenderable——
 * 断链数据在就绪度与发布终检就被挡住，不留给读路由 500。
 */
export function checkSectionIntegrity(input: {
  ast: DslAst
  deps: ValidatorDeps
  widgets: widgetsRepo.WidgetRow[]
  validations: widgetsRepo.WidgetValidationRow[]
  figures: textbookRepo.FigureRow[]
  notes?: string[]
}): ReadinessIssue[] {
  const issues: ReadinessIssue[] = validateDsl(input.ast, input.deps, input.notes).map((issue) => ({
    code: issue.code,
    line: issue.line,
    message: issue.suggestion ? `${issue.message}；最接近的已收录术语：${issue.suggestion}` : issue.message,
  }))
  const passed = new Set(
    input.validations.filter((row) => row.status === 'pass').map((row) => `${row.widget_id}:${row.assertion}`),
  )
  for (const row of input.widgets) {
    const parsed = widgetSpec.safeParse(row.spec)
    if (!parsed.success) {
      issues.push({
        code: 'widget_unproven',
        line: null,
        message: `课件 ${widgetLabel(row)}的 spec 不符合契约形状`,
        widgetIds: [row.id],
      })
      continue
    }
    const declared = Object.keys(parsed.data.assertions)
    const unproven = [...declared, ...missingRequiredAssertions(parsed.data)].filter(
      (name) => !passed.has(`${row.id}:${name}`),
    )
    if (unproven.length === 0) continue
    issues.push({
      code: 'widget_unproven',
      line: null,
      message: `课件 ${widgetLabel(row)}的断言 ${unproven.join('、')} 没有程序证明`,
      widgetIds: [row.id],
    })
  }
  for (const row of input.figures) {
    const parsed = studentFigure.safeParse(toStudentFigure(row))
    if (parsed.success) continue
    const reason = parsed.error.issues.some((issue) => issue.path[0] === 'alt')
      ? '缺少说明文字'
      : '缺少可渲染的媒体（关键帧缺帧 / 位图缺文件 / 矢量图缺内容）'
    issues.push({
      code: 'figure_unrenderable',
      line: null,
      message: `图示「${row.caption || row.id}」投影到学员视图不合法：${reason}`,
    })
  }
  return issues
}

/** 新引入的问题（code + message 比对，行号不计）：教师只许修问题，不许引入新问题。 */
export function newIssuesOf(before: ReadinessIssue[], after: ReadinessIssue[]): ReadinessIssue[] {
  const pool = new Map<string, number>()
  for (const issue of before) {
    const key = `${issue.code}\n${issue.message}`
    pool.set(key, (pool.get(key) ?? 0) + 1)
  }
  return after.filter((issue) => {
    const key = `${issue.code}\n${issue.message}`
    const left = pool.get(key) ?? 0
    if (left === 0) return true
    pool.set(key, left - 1)
    return false
  })
}

/** 库内一节的完整性：装配依赖 → 解析正文 → 纯函数检查（正文未落库 / 解析失败也是问题）。 */
export async function checkSectionIntegrityById(
  courseId: string,
  section: textbookRepo.SectionContentRow,
): Promise<ReadinessIssue[]> {
  if (section.body_format === 'deck') return checkDeckIntegrity(courseId, section)
  if (section.body === null) {
    return [{ code: 'body_missing', line: null, message: '正文未落库' }]
  }
  const version = section.dsl_version ?? DSL_VERSION
  let ast: DslAst
  try {
    ast = parseDsl(section.body, version)
  } catch (err) {
    return [{ code: 'body_syntax_error', line: null, message: `正文解析失败：${(err as Error).message}` }]
  }
  const { deps, widgets, figures } = await loadValidatorBundle(courseId, section.section_id)
  const validations =
    widgets.length === 0 ? [] : await widgetsRepo.listValidations(widgets.map((row) => row.id))
  return checkSectionIntegrity({ ast, deps, widgets, validations, figures })
}

/**
 * 页版节的完整性（arch/06 §14）：片段过白名单，且它引用的行情、关键帧、素材单元
 * 在本节真实存在——页版没有「课件断言证明」这一层，图表与回放画的是真实行情，
 * 引用不存在就是画不出来的空组件。
 */
async function checkDeckIntegrity(
  courseId: string,
  section: textbookRepo.SectionContentRow,
): Promise<ReadinessIssue[]> {
  if (section.deck_html === null) {
    return [{ code: 'deck_missing', line: null, message: '页版课件未落库' }]
  }
  const clean = sanitizeDeckFragment(section.deck_html)
  if (!clean.ok) {
    return [
      {
        code: 'deck_invalid',
        line: null,
        message: `页版课件未过白名单：${formatDeckProblems(clean.problems).slice(0, 300)}`,
      },
    ]
  }
  const [stocks, frames, unitRows] = await Promise.all([
    quotesRepo.listCaseStocks(courseId, section.section_id),
    listSectionFrames(courseId, section.section_id),
    listSourceUnitsByCourse(courseId),
  ])
  const issues: ReadinessIssue[] = []
  for (const code of clean.info.stockCodes) {
    const stock = stocks.find((row) => row.code === code)
    if (!stock) {
      issues.push({ code: 'deck_stock_unknown', line: null, message: `页版引用了本节案例股之外的标的 ${code}` })
      continue
    }
    const bars = await quotesRepo.barsFor(code, stock.period, stock.window_start, stock.window_end)
    if (bars.length === 0) {
      issues.push({
        code: 'deck_stock_unavailable',
        line: null,
        message: `案例股 ${code} 在窗口 ${stock.window_start} ~ ${stock.window_end} 内没有行情数据`,
      })
    }
  }
  const frameRefs = new Set<string>()
  frames.forEach((frame, index) => {
    frameRefs.add(`#${index + 1}`)
    frameRefs.add(String(index + 1))
    frameRefs.add(frame.id)
  })
  for (const ref of clean.info.frameRefs) {
    if (!frameRefs.has(ref)) {
      issues.push({ code: 'deck_frame_missing', line: null, message: `页版引用的关键帧 ${ref} 不在本节可用关键帧里` })
    }
  }
  const unitIds = new Set(unitRows.map((row) => row.id))
  for (const id of clean.info.unitIds) {
    if (!unitIds.has(id)) {
      issues.push({ code: 'deck_unit_unknown', line: null, message: `页版引用的素材单元 ${id} 不存在` })
    }
  }
  return issues
}

/**
 * 课程就绪度快照（教师端需求 T15/T18）：full + structural 指纹用同一批行算，
 * 签批状态由签批表最新一行与 structural 指纹判定（`approvalStateOf`）。
 * 只有已生产节（status=complete）参与判定；未进制作的节不计入待办。
 */
export type CourseIntegritySnapshot = {
  readiness: CourseReadiness
  fullFingerprint: string
  structuralFingerprint: string
}

export async function inspectCourseIntegrity(courseId: string): Promise<CourseIntegritySnapshot> {
  const [sections, figures, widgets, stocks] = await Promise.all([
    textbookRepo.listSectionContents(courseId),
    textbookRepo.listCourseFigures(courseId),
    widgetsRepo.listCourseWidgets(courseId),
    quotesRepo.listCaseStocksForCourse(courseId),
  ])
  const input = { sections, figures, widgets, stocks }
  const fullFingerprint = contentFingerprintOf(input, 'full')
  const structuralFingerprint = contentFingerprintOf(input, 'structural')
  const produced = sections.filter((section) => section.status === 'complete')
  const perSection = await Promise.all(
    produced.map(async (section) => ({
      sectionId: section.section_id,
      title: section.title,
      issues: await checkSectionIntegrityById(courseId, section),
    })),
  )
  const todoCount = perSection.reduce((sum, item) => sum + item.issues.length, 0)
  const latest = await publishRepo.latestApproval(courseId)
  const readiness: CourseReadiness = {
    courseId,
    fingerprint: fullFingerprint,
    approval: approvalStateOf(latest, structuralFingerprint),
    ready: produced.length > 0 && todoCount === 0,
    todoCount,
    sections: perSection.map((item) => ({
      sectionId: item.sectionId,
      title: item.title,
      ok: item.issues.length === 0,
      gates: gatesOfIssues(item.issues),
    })),
  }
  return { readiness, fullFingerprint, structuralFingerprint }
}

/** 课程就绪度（教师端需求 T15）：就绪度展示与发布终检的入口。 */
export async function checkCourseIntegrity(courseId: string): Promise<CourseReadiness> {
  return (await inspectCourseIntegrity(courseId)).readiness
}

// ---------------------------------------------------------------- 内容指纹

export type FingerprintInput = {
  sections: textbookRepo.SectionContentRow[]
  figures: textbookRepo.FigureRow[]
  widgets: widgetsRepo.WidgetRow[]
  stocks: quotesRepo.CaseStockRow[]
}

export type FingerprintMode = 'full' | 'structural'

/**
 * 内容指纹（纯函数，arch/05 §12）：full 覆盖节教材（dslVersion + 正文）、课件
 * citations（排序去重）、课件（id/type/code/specVersion/spec/assertions）、图示
 * （id/kind/caption/assetId/sec/spec）、节级案例股清单；structural 只取各节
 * `structuralProfile` + 图示去 caption 与路径 + 课件同 full——措辞、样式、换图不
 * 改 structural，事实段 / 锚 / 数字 / 课件断言变化才改。
 */
export function contentFingerprintOf(input: FingerprintInput, mode: FingerprintMode): string {
  const widgets = input.widgets.map((row) => [
    row.id,
    row.section_id,
    row.type,
    row.code,
    row.spec_version,
    row.spec,
  ])
  // 图示：structural 去 caption（措辞）与 path（存储位置），换图不改 structural。
  const figures = input.figures.map((row) =>
    mode === 'full'
      ? [
          row.id,
          row.section_id,
          row.kind,
          row.caption,
          row.asset_id,
          row.sec,
          row.unit_id,
          row.frame_id,
          row.template,
          row.params,
          row.svg,
        ]
      : [
          row.id,
          row.section_id,
          row.kind,
          row.asset_id,
          row.sec,
          row.unit_id,
          row.frame_id,
          row.template,
          row.params,
          row.svg,
        ],
  )
  // 文章版各列与迁移 043 之前完全一致（既有签批的指纹不受影响）；页版节走 deck_html / 页版画像。
  const sections = input.sections.map((row) =>
    mode === 'full'
      ? row.body_format === 'deck'
        ? [row.section_id, row.title, row.sort_order, null, null, row.deck_html]
        : [row.section_id, row.title, row.sort_order, row.dsl_version, row.body]
      : [row.section_id, row.title, row.sort_order, profileOf(row)],
  )
  const payload =
    mode === 'full'
      ? {
          sections,
          citations: [...new Set(input.widgets.flatMap(citationOf))].sort(),
          widgets,
          figures,
          stocks: input.stocks.map((row) => [
            row.section_id,
            row.code,
            row.name,
            row.exchange,
            row.period,
            row.window_start,
            row.window_end,
            row.events,
          ]),
        }
      : { sections, widgets, figures }
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

function citationOf(row: widgetsRepo.WidgetRow): string[] {
  const parsed = widgetSpec.safeParse(row.spec)
  return parsed.success ? parsed.data.citations : []
}

/** structural 指纹里 `:::figure` 的 figureId 打码：换图（走图片专用端点）不算结构性改动。 */
const FIGURE_ID_ATTR = /(\bfigureId=)fig_[0-9a-f]{16}/g

function profileOf(
  row: textbookRepo.SectionContentRow,
): StructuralProfile | null | { broken: true } | { deck: ReturnType<typeof deckProfileOf> | 'broken' } {
  if (row.body_format === 'deck') {
    if (row.deck_html === null) return null
    const clean = sanitizeDeckFragment(row.deck_html)
    return clean.ok ? { deck: deckProfileOf(clean.info) } : { deck: 'broken' }
  }
  if (row.body === null) return null
  try {
    return structuralProfile(row.body.replace(FIGURE_ID_ATTR, '$1*'), row.dsl_version ?? DSL_VERSION)
  } catch {
    return { broken: true }
  }
}

function widgetLabel(row: widgetsRepo.WidgetRow): string {
  return row.code ? `${row.type}「${row.code}」` : row.type
}

export async function courseFingerprint(courseId: string, mode: FingerprintMode): Promise<string> {
  const [sections, figures, widgets, stocks] = await Promise.all([
    textbookRepo.listSectionContents(courseId),
    textbookRepo.listCourseFigures(courseId),
    widgetsRepo.listCourseWidgets(courseId),
    quotesRepo.listCaseStocksForCourse(courseId),
  ])
  return contentFingerprintOf({ sections, figures, widgets, stocks }, mode)
}
