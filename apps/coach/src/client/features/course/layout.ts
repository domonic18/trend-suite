import type { StudentCourseOutline, StudentCourseSummary } from '@trend-suite/contracts'

/** 右栏对话宽度与课程目录折叠态的本机持久化键。 */
export const LAYOUT_KEY = 'trend-coach.layout.v1'

/** 左列功能菜单栏固定宽度（不拖不折）。 */
export const MENU_WIDTH = 64
/** 课程目录位于菜单栏与阅读区之间；窄屏改抽屉，不占 grid 列。 */
export const TOC_WIDTH = 248
export const CHAT_MIN_WIDTH = 260
export const CHAT_MAX_WIDTH = 560
export const CHAT_DEFAULT_WIDTH = 348
/** ≤1100：目录改抽屉；≤900：对话面板改抽屉；≤700：菜单栏隐藏。 */
export const TOC_DRAWER_BREAKPOINT = 1100
export const CHAT_DRAWER_BREAKPOINT = 900
export const MENU_HIDE_BREAKPOINT = 700

export interface PanelLayout {
  chatWidth: number
  chatCollapsed: boolean
  tocCollapsed: boolean
}

export const DEFAULT_LAYOUT: PanelLayout = {
  chatWidth: CHAT_DEFAULT_WIDTH,
  chatCollapsed: false,
  tocCollapsed: false,
}

export function clampChatWidth(width: number): number {
  if (!Number.isFinite(width)) return CHAT_DEFAULT_WIDTH
  return Math.min(CHAT_MAX_WIDTH, Math.max(CHAT_MIN_WIDTH, Math.round(width)))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 任意来源（本机存储 / 旧版本）的布局对象夹取到合法区间。 */
export function clampLayout(value: unknown): PanelLayout {
  if (!isRecord(value)) return { ...DEFAULT_LAYOUT }
  return {
    chatWidth: typeof value.chatWidth === 'number' ? clampChatWidth(value.chatWidth) : CHAT_DEFAULT_WIDTH,
    chatCollapsed: value.chatCollapsed === true,
    tocCollapsed: value.tocCollapsed === true,
  }
}

export function parseLayoutJson(text: string | null): PanelLayout {
  if (text === null || text === '') return { ...DEFAULT_LAYOUT }
  try {
    return clampLayout(JSON.parse(text))
  } catch {
    return { ...DEFAULT_LAYOUT }
  }
}

/** 对话栏列宽的 CSS 变量：拖动中由 JS 直接写变量（不触发 React 重渲染），松手后落回布局状态。 */
export const CHAT_WIDTH_VAR = '--tc-chat-w'

/**
 * 面板主体的 grid 模板：菜单栏 / 课程目录 / 阅读区 / 对话栏。
 * - ≤700：单列（菜单栏隐藏，目录与对话栏都是抽屉）
 * - ≤1100：目录改抽屉；≤900 或列表视图时对话栏也不占列
 * - 宽屏：目录与对话栏各自折叠成 0 列，阅读区始终占满剩余空间
 */
export function gridTemplateFor(
  width: number,
  layout: PanelLayout,
  withChat: boolean,
  withToc = withChat,
): string {
  if (width <= MENU_HIDE_BREAKPOINT) return 'minmax(0, 1fr)'
  const toc = withToc && width > TOC_DRAWER_BREAKPOINT ? `${layout.tocCollapsed ? 0 : TOC_WIDTH}px ` : ''
  const reader = `${toc}minmax(0, 1fr)`
  if (width <= CHAT_DRAWER_BREAKPOINT || !withChat) return `${MENU_WIDTH}px ${reader}`
  if (layout.chatCollapsed) return `${MENU_WIDTH}px ${reader} 0px`
  return `${MENU_WIDTH}px ${reader} var(${CHAT_WIDTH_VAR}, ${CHAT_DEFAULT_WIDTH}px)`
}

/** 课程名搜索：大小写不敏感的包含匹配；空查询原样返回。 */
export function filterCourses(
  courses: readonly StudentCourseSummary[],
  query: string,
): StudentCourseSummary[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return [...courses]
  return courses.filter((course) => course.title.toLowerCase().includes(needle))
}

export type CourseCardStatus = 'idle' | 'doing' | 'done'

/** 课程卡状态：学完 / 学习中 / 未开始。 */
export function courseCardStatus(course: StudentCourseSummary): CourseCardStatus {
  if (course.sectionCount > 0 && course.completedSectionCount >= course.sectionCount) return 'done'
  if (course.completedSectionCount > 0 || course.progress > 0) return 'doing'
  return 'idle'
}

/** 目录侧栏进度：按大纲里的节计数。 */
export function tocProgress(outline: StudentCourseOutline): { total: number; done: number; pct: number } {
  let total = 0
  let done = 0
  for (const chapter of outline.chapters) {
    for (const item of chapter.sections) {
      total += 1
      if (item.completed) done += 1
    }
  }
  return { total, done, pct: total === 0 ? 0 : Math.round((done / total) * 100) }
}

/** 键盘调宽对话栏：每按一次移动 16px；← 变宽、→ 变窄、Home / End 到两端。 */
export const CHAT_RESIZE_STEP = 16

/** 分隔条按键 → 新的对话栏宽度；不是调宽键返回 null。 */
export function nextChatWidth(current: number, key: string): number | null {
  if (key === 'ArrowLeft') return current + CHAT_RESIZE_STEP
  if (key === 'ArrowRight') return current - CHAT_RESIZE_STEP
  if (key === 'Home') return CHAT_MIN_WIDTH
  if (key === 'End') return CHAT_MAX_WIDTH
  return null
}
