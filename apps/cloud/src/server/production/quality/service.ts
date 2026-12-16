import 'server-only'
import { DSL_VERSION, type SectionQualityRecord, type SessionUser } from '@trend-suite/contracts'
import { collectUnitRefs, parseDsl } from '@trend-suite/dsl'
import { findCourseById } from '@/server/content/repo'
import { findCoursePlanInput } from '@/server/content/plans/repo'
import { unitFactsOf } from '@/server/content/plans/planning'
import * as textbookRepo from '@/server/content/textbook/repo'
import * as widgetsRepo from '@/server/content/widgets/repo'
import * as quotesRepo from '@/server/content/quotes/repo'
import { listSourceUnitsByCourse } from '@/server/pipeline/processing/repo'
import { conflict, notFound } from '@/server/lib/http'
import { requireOwnedCourse } from '@/server/content/service'
import { LlmError, type FetchLike } from '@/server/content/agents/llm'
import * as repo from '@/server/production/repo'
import { renderDesign } from '../brief'
import { collectFigureRefs } from '../figure-orphans'
import { runQualityCritic, widgetSummaryOf, type QualitySnapshot } from './critic'

/**
 * 质量复核的服务端执行点（arch/05 §7.1）：从库装配节的纯数据快照 → 复核员打分 →
 * 结果落 sections.quality。HTTP 端点（教师手动复评）与门禁（PR：评审放行前）共用。
 * 复核员出错不抛给节：记录 error、result 置空——软门禁绝不成为节的失败原因。
 */

/** 正文 DSL 的转写摘录长度（快照里给复核员的事实依据）。 */
const UNIT_EXCERPT_CHARS = 400

export async function loadQualitySnapshot(courseId: string, sectionId: string): Promise<QualitySnapshot | null> {
  const [course, planInput, sectionRow, content, figureRows, widgetRows, stocks] = await Promise.all([
    findCourseById(courseId),
    findCoursePlanInput(courseId),
    repo.findSection(courseId, sectionId),
    textbookRepo.findSectionContent(courseId, sectionId),
    textbookRepo.listFigures(courseId, sectionId),
    widgetsRepo.listWidgets(courseId, sectionId),
    quotesRepo.listCaseStocks(courseId, sectionId),
  ])
  if (!course || !content) return null
  const unitIds = content.body ? safeUnitRefs(content.body, content.dsl_version ?? DSL_VERSION) : []
  const unitRows = unitIds.length > 0 ? (await listSourceUnitsByCourse(courseId)).filter((row) => unitIds.includes(row.id)) : []
  const figureRefs = collectFigureRefs({
    body: content.body,
    dslVersion: content.dsl_version,
    widgets: widgetRows.map((row) => ({ type: row.type, spec: row.spec })),
  })
  return {
    courseTitle: course.title,
    goal: planInput?.goal ?? '',
    sectionTitle: content.title,
    design: renderDesign(sectionRow ? repo.designOf(sectionRow) : null),
    units: unitRows.map((row) => ({
      id: row.id,
      startMs: row.start_ms,
      endMs: row.end_ms,
      teachingPoints: unitFactsOf(row.extra).teachingPoints,
      excerpt: row.text.slice(0, UNIT_EXCERPT_CHARS),
    })),
    body: content.body,
    figures: figureRows.map((row) => ({
      id: row.id,
      kind: row.kind,
      caption: row.caption,
      template: row.template,
      prompt: row.prompt,
      params: row.params,
      unitId: row.unit_id,
      sec: row.sec,
      referenced: figureRefs.has(row.id),
    })),
    widgets: widgetRows.map((row) => ({ type: row.type, code: row.code, ...widgetSummaryOf(row.type, row.spec) })),
    stocks: stocks.map((row) => ({
      code: row.code,
      name: row.name,
      period: row.period,
      windowStart: row.window_start,
      windowEnd: row.window_end,
    })),
  }
}

/** 语法错的正文不炸掉快照——单元引用取空（复核员照常能判正文本身）。 */
function safeUnitRefs(body: string, version: number): string[] {
  try {
    return collectUnitRefs(parseDsl(body, version))
  } catch {
    return []
  }
}

function describeCriticError(err: unknown): string {
  if (err instanceof LlmError) return `${err.code}: ${err.message}`
  return err instanceof Error ? err.message : String(err)
}

/**
 * 复核一节并落库（教师手动复评的 HTTP 端点）：没有正文的节直接 409；
 * 复核员出错 → 记录 error、result 置空，不抛。手动复评的 reviseRounds 恒 0（不累计返工轮次）。
 */
export async function evaluateSectionQualityInternal(
  courseId: string,
  sectionId: string,
  opts: { fetchImpl?: FetchLike } = {},
): Promise<SectionQualityRecord> {
  const section = await repo.findSection(courseId, sectionId)
  if (!section) throw notFound('节不存在')
  if (section.body_status !== 'draft') throw conflict('本节还没有通过校验的正文，无法复核')
  const record = await judgeSectionQuality(section, opts)
  if (!record) throw notFound('节不存在')
  await repo.saveSectionQuality(section.id, record)
  return record
}

/**
 * 复核一节不落库（手动复评与门禁共用）：复核员出错 → result 置空、error 带原因，不抛。
 * 返回 null 表示节内容不存在（调用方决定 404 还是跳过）。
 */
export async function judgeSectionQuality(
  section: repo.SectionRow,
  opts: { fetchImpl?: FetchLike } = {},
): Promise<SectionQualityRecord | null> {
  const snapshot = await loadQualitySnapshot(section.course_id, section.section_id)
  if (!snapshot) return null
  try {
    return { result: await runQualityCritic({ snapshot, refId: section.id, ...opts }), error: null }
  } catch (err) {
    return { result: null, error: describeCriticError(err).slice(0, 300) }
  }
}

/** 教师手动复评：写动作权限同其他课程写动作（producer 本人 / admin；operator 只读）。 */
export async function evaluateSectionQuality(
  actor: SessionUser,
  courseId: string,
  sectionId: string,
  opts: { fetchImpl?: FetchLike } = {},
): Promise<SectionQualityRecord> {
  await requireOwnedCourse(actor, courseId)
  return evaluateSectionQualityInternal(courseId, sectionId, opts)
}
