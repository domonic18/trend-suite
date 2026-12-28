import type {
  DslAst,
  StudentCourseOutline,
  StudentOutlineSection,
  WidgetType,
  WidgetView,
} from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { listedWidgets } from './widgets.js'

/**
 * 课程学习面板的纯函数装配：正文标题锚点、课件分区（互动课件 / 随堂测验）、
 * 目录平铺与相邻节。与 DslBody 的渲染口径保持一致，便于单测。
 */

/** 随堂测验题型：单独成区、按题号渲染，作答只在本机判分。 */
export const QUIZ_WIDGET_TYPES: readonly WidgetType[] = ['mcq-quiz', 'pattern-quiz', 'calc-trainer']

export interface LessonWidgets {
  interactive: WidgetView[]
  quizzes: WidgetView[]
}

/**
 * 单列课件分区：正文 `:::replay` 内联的回放课件不进任何一列；
 * 其余按题型分成互动课件与随堂测验。
 */
export function splitLessonWidgets(ast: DslAst | null, widgets: readonly WidgetView[]): LessonWidgets {
  const interactive: WidgetView[] = []
  const quizzes: WidgetView[] = []
  for (const widget of listedWidgets(ast, widgets)) {
    if (QUIZ_WIDGET_TYPES.includes(widget.type)) quizzes.push(widget)
    else interactive.push(widget)
  }
  return { interactive, quizzes }
}

export function headingId(index: number): string {
  return `tc-h-${index}`
}

const HEADING_RE = /^(#{1,4})\s+(.+)$/

/** 正文标题里的行内标记去掉，只留可读文本（大纲条目）。 */
export function headingText(raw: string): string {
  return raw
    .replace(/\[\[(?:unit|stock):[^|\]]+\|([^\]]+)\]\]/g, '$1')
    .replace(/\[([^[\]]+)\]\{[^{}]*\}/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function proseHeadingLines(text: string): Array<{ level: number; text: string }> {
  const headings: Array<{ level: number; text: string }> = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const match = HEADING_RE.exec(line)
    if (match !== null) headings.push({ level: match[1]!.length, text: match[2]! })
  }
  return headings
}

/** 顶层散文段里的标题数量；块内 body 的标题不进大纲。 */
export function countHeadings(text: string): number {
  return proseHeadingLines(text).length
}

export interface LessonHeading {
  id: string
  text: string
  level: number
}

/**
 * 正文标题列表（右栏「本节大纲」的数据源）：解析成功时只取顶层散文段，
 * 解析失败回退为整段原文（与 DslBody 的回退渲染一致）。id 与渲染器一致。
 */
export function bodyHeadings(body: string, version: number | null): LessonHeading[] {
  let ast: DslAst | null = null
  try {
    ast = parseDsl(body, version ?? undefined)
  } catch {
    ast = null
  }
  const headings: LessonHeading[] = []
  if (ast === null) {
    for (const heading of proseHeadingLines(body)) {
      headings.push({
        id: headingId(headings.length),
        text: headingText(heading.text),
        level: heading.level,
      })
    }
    return headings
  }
  for (const segment of ast.segments) {
    if (segment.type !== 'prose') continue
    for (const heading of proseHeadingLines(segment.text)) {
      headings.push({
        id: headingId(headings.length),
        text: headingText(heading.text),
        level: heading.level,
      })
    }
  }
  return headings
}

export interface FlatSection {
  courseId: string
  chapterId: string
  chapterTitle: string
  chapterOrder: number
  section: StudentOutlineSection
  /** 章节号.节号，例如 1.2。 */
  number: string
  index: number
  total: number
}

/** 目录按阅读顺序平铺：章节 → 节。 */
export function flatSections(outline: StudentCourseOutline): FlatSection[] {
  const flat: Omit<FlatSection, 'index' | 'total'>[] = []
  for (const chapter of outline.chapters) {
    for (const section of chapter.sections) {
      flat.push({
        courseId: outline.id,
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        chapterOrder: chapter.order,
        section,
        number: `${chapter.order}.${section.order}`,
      })
    }
  }
  return flat.map((item, index) => ({ ...item, index, total: flat.length }))
}

export interface SectionNeighbors {
  current: FlatSection
  prev?: FlatSection
  next?: FlatSection
}

export function sectionNeighbors(
  outline: StudentCourseOutline,
  sectionId: string,
): SectionNeighbors | undefined {
  const flat = flatSections(outline)
  const index = flat.findIndex((item) => item.section.id === sectionId)
  if (index < 0) return undefined
  const prev = index > 0 ? flat[index - 1] : undefined
  const next = index + 1 < flat.length ? flat[index + 1] : undefined
  return {
    current: flat[index]!,
    ...(prev === undefined ? {} : { prev }),
    ...(next === undefined ? {} : { next }),
  }
}
