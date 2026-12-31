import type {
  DslAst,
  StudentCourseOutline,
  StudentOutlineSection,
  WidgetType,
  WidgetView,
} from '@trend-suite/contracts'
import { listedWidgets } from '../../lib/widgets.js'

/**
 * 课程学习面板的纯函数装配：课件分区（互动课件 / 随堂测验）、目录平铺与相邻节。
 * 正文标题锚点在 reader/headings.ts（与 DslBody 的渲染口径保持一致）。
 */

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
