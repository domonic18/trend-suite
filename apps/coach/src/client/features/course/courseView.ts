import type {
  DslAst,
  StudentCourseOutline,
  StudentCourseSummary,
  StudentQaContext,
  StudentSection,
} from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import type { Translate } from '../../lib/errors.js'
import { flatSections } from './course.js'
import { countWatched, getStoredPosition, setStoredPosition } from './courseStore.js'

/**
 * 课程页的纯装配：把状态机里的原始状态算成视图要用的派生值。
 * 不含 React；涉及本机位置表 / 已看片段表的读取放在这里，随进度事件重算。
 */

/** 发送给云端的面板对话上下文：当前节 + 播放位置 + 选中的原文（≤2000 字，仅本机）。 */
export function buildQaContext(
  section: StudentSection,
  positionMs: number,
  selectedText: string | null,
): StudentQaContext {
  const context: StudentQaContext = {
    courseId: section.courseId,
    courseTitle: section.courseTitle,
    sectionId: section.id,
    sectionTitle: section.title,
  }
  if (positionMs > 0) context.positionMs = Math.round(positionMs)
  if (selectedText !== null && selectedText !== '') context.selectedText = selectedText.slice(0, 2000)
  return context
}

/** 选中即问气泡的位置：选区上方居中（贴顶时翻到下方），左右不出视口。 */
export function bubblePosition(rect: DOMRect, viewportWidth: number): { top: number; left: number } {
  const left = Math.min(Math.max(rect.left + rect.width / 2, 76), Math.max(76, viewportWidth - 76))
  const top = rect.top >= 64 ? rect.top - 44 : rect.bottom + 10
  return { top, left }
}

/** 节正文解析成 DSL 语法树；空正文或解析失败都回退为 null（按原文渲染）。 */
export function parseSectionAst(section: StudentSection | null): DslAst | null {
  const body = section?.body ?? ''
  if (body.trim() === '') return null
  try {
    return parseDsl(body, section?.dslVersion ?? undefined)
  } catch {
    return null
  }
}

/** 页版节（arch/06 §14）：body 为空，整页由服务端装配，宿主 iframe 零信任承载。 */
export function deckDocOf(section: StudentSection | null): string | null {
  return section?.format === 'deck' ? (section.deck?.doc ?? null) : null
}

export function hasBody(section: StudentSection | null): boolean {
  return section !== null && section.body !== null && section.body.trim() !== ''
}

export interface CourseStats {
  total: number
  done: number
  pct: number
}

/** 头部进度：当前课程的大纲就绪就按大纲的节算，否则用课程列表里的摘要。 */
export function courseStats(
  outline: StudentCourseOutline | null,
  activeCourseId: string | null,
  summary: StudentCourseSummary | null,
): CourseStats {
  if (outline === null || outline.id !== activeCourseId) {
    return {
      total: summary?.sectionCount ?? 0,
      done: summary?.completedSectionCount ?? 0,
      pct: summary?.progress ?? 0,
    }
  }
  const flat = flatSections(outline)
  const done = flat.filter((item) => item.section.completed).length
  return { total: flat.length, done, pct: flat.length === 0 ? 0 : Math.round((done / flat.length) * 100) }
}

/**
 * 节头进度摘要：完成态 / 播放位置百分比、已看片段数（本机内存表）与随堂测验数。
 * 不做记忆：播放位置与已看片段都在模块级内存表里，随进度事件的重渲染现算才准。
 */
export function sectionMetaOf(
  t: Translate,
  section: StudentSection,
  completed: boolean,
  quizCount: number,
): string[] {
  const position = getStoredPosition(section.courseId, section.id) ?? 0
  const maxToMs = Math.max(0, ...section.clips.map((clip) => clip.toMs))
  const watchPct = maxToMs > 0 ? Math.min(100, Math.round((position / maxToMs) * 100)) : position > 0 ? 100 : 0
  const meta = [completed ? t('course.statusDone') : t('course.headPct', { progress: watchPct })]
  if (section.clips.length > 0) {
    meta.push(
      t('course.watchedClips', {
        watched: countWatched(
          section.courseId,
          section.id,
          section.clips.map((clip) => clip.segmentId),
        ),
        total: section.clips.length,
      }),
    )
  }
  if (quizCount > 0) meta.push(t('course.quizCount', { count: quizCount }))
  return meta
}

/** 大纲就绪时把云端保存的学习位置灌进本机位置表（本机已有的不动）。 */
export function seedStoredPositions(outline: StudentCourseOutline): void {
  for (const chapter of outline.chapters) {
    for (const item of chapter.sections) {
      if (getStoredPosition(outline.id, item.id) === undefined && item.positionMs > 0) {
        setStoredPosition(outline.id, item.id, item.positionMs)
      }
    }
  }
}
