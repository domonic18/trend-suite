import 'server-only'
import {
  planGlossaryView,
  planSectionPlanView,
  planSkeletonView,
  type SectionDesign,
} from '@trend-suite/contracts'
import { findCourseById } from '@/server/content/repo'
import { findApprovedPlan, findCoursePlanInput, listConceptRows } from '@/server/content/plans/repo'
import { unitFactsOf } from '@/server/content/plans/planning'
import { listSourceUnitsByCourse } from '@/server/pipeline/processing/repo'
import { promptText } from '@/server/prompts/catalog'
import { listSections, type SectionRow } from './repo'

/**
 * 节简报（arch/05 §6「设计先于制作」）：节 Agent 动笔前拿到的本节上下文——课程目标、
 * 在课程里的位置、**绑定素材的教学要点**、相关概念与术语。
 *
 * 节与证据单元的绑定在批准方案里早就算好了（骨架节点 sourceUnitIds，批准时按
 * section_id == 节点 id 播种 sections）——这里只是 join，零 LLM。方案覆盖不到的节
 * （方案前建的课 / 批准后 add_chapter）回退到本章课时的单元并集，仍没有就给空清单：
 * 简报缺席不是失败，模型照常走 search_source_units。
 */

export type BriefUnit = {
  id: string
  startMs: number
  endMs: number
  teachingPoints: string[]
  visualDesc: string | null
  chartType: string | null
  frameIds: string[]
  excerpt: string
}

export type SectionBrief = {
  courseTitle: string
  goal: string
  /** 所属章名（骨架里本节的父节点）；null = 骨架覆盖不到本节。 */
  chapterTitle: string | null
  /** 1 起。 */
  index: number
  total: number
  prevTitle: string | null
  nextTitle: string | null
  units: BriefUnit[]
  concepts: { name: string; aliases: string[]; definition: string | null }[]
  glossary: { term: string; note: string | null }[]
}

/** 简报里的转写摘录长度（要全文用 read_source_unit）。 */
export const BRIEF_EXCERPT_CHARS = 600
const BRIEF_UNIT_MAX = 8
const BRIEF_FRAME_MAX = 3
const BRIEF_CONCEPT_MAX = 15
const BRIEF_GLOSSARY_MAX = 20

/**
 * 本节绑定的证据单元 id：骨架节点（id == section_id）的 sourceUnitIds；节点无绑定 →
 * 本章课时（sectionId 指向本章）的 sourceUnitIds 并集；都没有 → 空。
 */
export function boundUnitIdsOf(
  skeleton: { nodes: { id: string; parentId: string | null; sourceUnitIds: string[] }[] },
  lessons: { sectionId: string | null; sourceUnitIds: string[] }[],
  sectionId: string,
): string[] {
  const node = skeleton.nodes.find((item) => item.id === sectionId)
  if (node && node.sourceUnitIds.length > 0) return [...node.sourceUnitIds]
  const chapterId = node?.parentId ?? null
  const ids = lessons
    .filter((lesson) => lesson.sectionId === sectionId || (chapterId !== null && lesson.sectionId === chapterId))
    .flatMap((lesson) => lesson.sourceUnitIds)
  return [...new Set(ids)]
}

/** 相关概念：名称或别名出现在本节单元要点 / 摘录里的；没有绑定单元时给课程概念表前 N 条。 */
export function relatedConceptsOf(
  concepts: { name: string; aliases: string[]; definition: string | null }[],
  units: BriefUnit[],
): SectionBrief['concepts'] {
  const named = concepts.filter((concept) => concept.name.length > 0)
  if (units.length === 0) return named.slice(0, BRIEF_CONCEPT_MAX)
  const haystack = units.map((unit) => `${unit.teachingPoints.join('\n')}\n${unit.excerpt}`).join('\n')
  return named
    .filter((concept) => haystack.includes(concept.name) || concept.aliases.some((alias) => alias.length > 0 && haystack.includes(alias)))
    .slice(0, BRIEF_CONCEPT_MAX)
}

export async function sectionBriefOf(courseId: string, section: SectionRow): Promise<SectionBrief> {
  const [course, planInput, plan, sections, unitRows, concepts] = await Promise.all([
    findCourseById(courseId),
    findCoursePlanInput(courseId),
    findApprovedPlan(courseId),
    listSections(courseId),
    listSourceUnitsByCourse(courseId),
    listConceptRows(courseId),
  ])
  const skeleton = planSkeletonView.safeParse(plan?.skeleton)
  const sectionPlan = planSectionPlanView.safeParse(plan?.section_plan)
  const glossary = planGlossaryView.safeParse(plan?.glossary)
  const nodes = skeleton.success ? skeleton.data.nodes : []
  const lessons = sectionPlan.success ? sectionPlan.data.lessons : []
  const node = nodes.find((item) => item.id === section.section_id)
  const chapterTitle = node?.parentId ? (nodes.find((item) => item.id === node.parentId)?.title ?? null) : null

  const unitIds = boundUnitIdsOf({ nodes }, lessons, section.section_id)
  const rowById = new Map(unitRows.map((row) => [row.id, row]))
  const units: BriefUnit[] = unitIds
    .flatMap((id) => {
      const row = rowById.get(id)
      if (!row) return []
      const facts = unitFactsOf(row.extra)
      return [
        {
          id: row.id,
          startMs: row.start_ms,
          endMs: row.end_ms,
          teachingPoints: facts.teachingPoints,
          visualDesc: row.visual_desc,
          chartType: facts.chartType,
          frameIds: facts.frameIds.slice(0, BRIEF_FRAME_MAX),
          excerpt: row.text.slice(0, BRIEF_EXCERPT_CHARS),
        },
      ]
    })
    .slice(0, BRIEF_UNIT_MAX)

  const conceptList = relatedConceptsOf(
    concepts.map((row) => ({ name: row.name, aliases: row.aliases, definition: row.definition })),
    units,
  )
  const conceptNames = new Set(conceptList.map((concept) => concept.name))
  const glossaryList = (glossary.success ? glossary.data.items : [])
    .filter((item) => !conceptNames.has(item.term))
    .slice(0, BRIEF_GLOSSARY_MAX)
    .map((item) => ({ term: item.term, note: item.note }))

  const index = sections.findIndex((item) => item.id === section.id)
  const prev = index > 0 ? sections[index - 1] : null
  const next = index >= 0 && index < sections.length - 1 ? sections[index + 1] : null
  return {
    courseTitle: course?.title ?? '',
    goal: planInput?.goal ?? '',
    chapterTitle,
    index: index + 1,
    total: sections.length,
    prevTitle: prev?.title ?? null,
    nextTitle: next?.title ?? null,
    units,
    concepts: conceptList,
    glossary: glossaryList,
  }
}

// ---------------------------------------------------------------- 文本形态

const mmss = (ms: number): string => {
  const total = Math.floor(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function renderBriefPosition(brief: SectionBrief): string {
  const parts = [
    brief.index > 0 && brief.total > 0 ? `第 ${brief.index} / ${brief.total} 节` : null,
    brief.chapterTitle ? `所属章「${brief.chapterTitle}」` : null,
    brief.prevTitle ? `上一节「${brief.prevTitle}」` : null,
    brief.nextTitle ? `下一节「${brief.nextTitle}」` : null,
  ]
  return parts.filter((part): part is string => part !== null).join(' · ') || '（无位置信息）'
}

export function renderBriefUnits(units: BriefUnit[]): string {
  if (units.length === 0) return '（方案没有为本节绑定素材单元——用 search_source_units 按关键词检索）'
  return units
    .map((unit) => {
      const lines = [`- [${unit.id}] ${mmss(unit.startMs)}~${mmss(unit.endMs)}`]
      if (unit.chartType) lines.push(`  画面：${unit.chartType}${unit.visualDesc ? `；${unit.visualDesc}` : ''}`)
      else if (unit.visualDesc) lines.push(`  画面：${unit.visualDesc}`)
      if (unit.frameIds.length > 0) lines.push(`  关键帧：${unit.frameIds.join('、')}（keyframe 图示可用）`)
      if (unit.teachingPoints.length > 0) lines.push(...unit.teachingPoints.map((point) => `  - ${point}`))
      lines.push(`  转写摘录：${unit.excerpt}`)
      return lines.join('\n')
    })
    .join('\n')
}

export function renderBriefConcepts(concepts: SectionBrief['concepts']): string {
  if (concepts.length === 0) return '（无）'
  return concepts
    .map((concept) => `- ${concept.name}${concept.aliases.length > 0 ? `（又称：${concept.aliases.join('、')}）` : ''}：${concept.definition ?? '（无定义）'}`)
    .join('\n')
}

export function renderBriefGlossary(glossary: SectionBrief['glossary']): string {
  if (glossary.length === 0) return '（无）'
  return glossary.map((item) => `- ${item.term}${item.note ? `：${item.note}` : ''}`).join('\n')
}

/** 简报进系统提示词的文本块（模板 production.section.brief）；装配失败 → 空串（简报缺席不是失败）。 */
export function renderBrief(brief: SectionBrief | null): string {
  if (!brief) return ''
  return promptText('production.section.brief', {
    courseTitle: brief.courseTitle,
    goal: brief.goal.trim() || '（未填写）',
    position: renderBriefPosition(brief),
    units: renderBriefUnits(brief.units),
    concepts: renderBriefConcepts(brief.concepts),
    glossary: renderBriefGlossary(brief.glossary),
  })
}

/** 教学设计的文本形态（质量复核快照用）：没有设计 → 「无」。 */
export function renderDesign(design: SectionDesign | null): string {
  if (!design) return '无'
  const lines = [
    `- 教学目标：${design.objectives.join('；')}`,
    `- 学员带走的判断：${design.takeaways.join('；')}`,
    `- 讲授顺序：${design.flow.map((step, i) => `${i + 1}) ${step}`).join(' → ')}`,
  ]
  if (design.figures.length > 0) {
    lines.push('- 图示计划：')
    lines.push(...design.figures.map((figure) => `  - [${figure.kind}] 意图：${figure.intent} ｜ 主体：${figure.subject}`))
  }
  if (design.interactives.length > 0) {
    lines.push('- 互动课件计划：')
    lines.push(...design.interactives.map((item) => `  - 练什么：${item.skill} ｜ 变什么：${item.controls} ｜ 看到什么：${item.insight}`))
  }
  return lines.join('\n')
}
