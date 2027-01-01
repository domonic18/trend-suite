import 'server-only'
import { DSL_VERSION, type SectionQualityRecord, type SessionUser } from '@trend-suite/contracts'
import { collectUnitRefs, parseDsl } from '@trend-suite/dsl'
import { deckTextOf } from '@/server/content/deck/projection'
import { sanitizeDeckFragment } from '@/server/content/deck/sanitizer'
import { findCourseById } from '@/server/content/repo'
import { findCoursePlanInput } from '@/server/content/plans/repo'
import { unitFactsOf } from '@/server/content/plans/planning'
import * as textbookRepo from '@/server/content/textbook/repo'
import * as widgetsRepo from '@/server/content/widgets/repo'
import * as quotesRepo from '@/server/content/quotes/repo'
import { listSourceUnitsByCourse } from '@/server/pipeline/processing/repo'
import { conflict, notFound } from '@/server/lib/http'
import { requireOwnedCourse } from '@/server/content/service'
import { LlmError } from '@/server/llm/errors'
import type { FetchLike } from '@/server/llm/gateway'
import * as repo from '@/server/production/repo'
import { renderDesign } from '../brief'
import { collectFigureRefs } from '../figure-orphans'
import { collectSpecUnitRefs, runQualityCritic, widgetSummaryOf, type QualitySnapshot } from './critic'

/**
 * 质量复核的服务端执行点（arch/05 §7.1）：从库装配节的纯数据快照 → 复核员打分 →
 * 结果落 sections.quality。HTTP 端点（教师手动复评）与门禁（PR：评审放行前）共用。
 * 复核员出错不抛给节：记录 error、result 置空——软门禁绝不成为节的失败原因。
 */

/** 转写摘录长度（快照里给复核员的事实依据）：证据单元全文通常 300~560 字，600 字即整段。 */
const UNIT_EXCERPT_CHARS = 600
/** 快照最多带的引用单元数（正文锚优先，其后图示 / 课件引用）——防提示词无界膨胀。 */
const UNIT_REFERENCED_MAX = 20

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
  // 页版节（arch/06 §14）：正文给纯文本摘录，画面与练习题从清洗器的页信息里取。
  const isDeck = content.body_format === 'deck'
  const deck = isDeck && content.deck_html !== null ? sanitizeDeckFragment(content.deck_html) : null
  const deckSlides = deck?.ok ? deck.info.slides : []
  // 复核员的事实依据 = 本节实际引用的单元并集（正文锚 → 图示 → 课件），按引用顺序；
  // 只看正文锚时，图 / 课件引的素材与有要点单元的转写原话都被判成「无依据」（对照课实案）。
  const referencedUnitIds = [
    ...(isDeck
      ? (deck?.ok ? deck.info.unitIds : [])
      : content.body
        ? safeUnitRefs(content.body, content.dsl_version ?? DSL_VERSION)
        : []),
    ...figureRows.map((row) => row.unit_id),
    ...widgetRows.flatMap((row) => collectSpecUnitRefs(row.spec)),
  ]
    .filter((id): id is string => typeof id === 'string')
    .filter((id, index, all) => all.indexOf(id) === index)
    .slice(0, UNIT_REFERENCED_MAX)
  const courseUnitRows = referencedUnitIds.length > 0 ? await listSourceUnitsByCourse(courseId) : []
  const courseUnitById = new Map(courseUnitRows.map((row) => [row.id, row]))
  const unitRows = referencedUnitIds.flatMap((id) => {
    const row = courseUnitById.get(id)
    return row ? [row] : []
  })
  const figureRefs = collectFigureRefs({
    body: content.body,
    dslVersion: content.dsl_version,
    widgets: widgetRows.map((row) => ({ type: row.type, spec: row.spec })),
  })
  return {
    courseTitle: course.title,
    goal: planInput?.goal ?? '',
    sectionTitle: content.title,
    format: isDeck ? 'deck' : 'dsl',
    design: renderDesign(sectionRow ? repo.designOf(sectionRow) : null),
    units: unitRows.map((row) => ({
      id: row.id,
      startMs: row.start_ms,
      endMs: row.end_ms,
      teachingPoints: unitFactsOf(row.extra).teachingPoints,
      excerpt: row.text.slice(0, UNIT_EXCERPT_CHARS),
    })),
    body: isDeck ? (deck?.ok ? deckTextOf(deck.info) : null) : content.body,
    figures: isDeck
      ? deckSlides.flatMap((slide) =>
          slide.visuals.map((visual, index) => ({
            id: `p${slide.index}-${index + 1}`,
            kind: visual.kind === 'frame' ? 'keyframe' : visual.kind,
            caption: visual.caption,
            template: null,
            prompt: null,
            params: visual.stock ? { stock: visual.stock } : null,
            unitId: null,
            sec: null,
            referenced: true,
          })),
        )
      : figureRows.map((row) => ({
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
    widgets: isDeck
      ? deckSlides.flatMap((slide) => [
          ...slide.quizzes.map((quiz, index) => ({
            type: 'deck-quiz',
            code: `p${slide.index}-q${index + 1}`,
            title: quiz.question,
            summary: JSON.stringify(quiz).slice(0, 1_200),
            unitIds: slide.unitIds,
          })),
          ...(slide.replays.length > 0
            ? [
                {
                  type: 'deck-replay',
                  code: `p${slide.index}-r`,
                  title: null,
                  summary: JSON.stringify(slide.replays).slice(0, 1_200),
                  unitIds: slide.unitIds,
                },
              ]
            : []),
        ])
      : widgetRows.map((row) => ({ type: row.type, code: row.code, ...widgetSummaryOf(row.type, row.spec) })),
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
