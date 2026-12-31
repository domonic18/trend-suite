import type {
  StudentCourseOutline,
  StudentCourseSummary,
  StudentPlaybackRequest,
  StudentPlaybackResponse,
  StudentProgress,
  StudentSection,
} from '@trend-suite/contracts'
import type { CoachStatus } from '../../../shared/model.js'
import { ApiError } from '../../lib/api.js'
import type { CourseJump } from './courseStore.js'

/**
 * 课程主面板的状态机（纯函数，不碰 React 与副作用）：会话、导航、播放、浮层四组状态
 * 放在同一个原子状态里，由事件驱动迁移——「登出要同时清掉会话与阅读态」这类跨组不变式
 * 在 reducer 里一次完成，也因此可以脱离浏览器单测（test/panel-state.test.ts）。
 * 副作用（请求、滚动、本机存储、对话流中止）全部留在 useCoursePanel 的动作与 effect 里。
 */

/** 未登录时的两个页面：启动页（介绍趋势交易理论）→ 登录 / 注册页。 */
export type GuestPhase = 'welcome' | 'login'

/** 一次「打开某一节」的请求身份：nonce 变了才算新的打开。 */
export interface PanelTarget {
  courseId?: string
  sectionId: string
  jump?: CourseJump
  nonce: number
}

export type PlaybackState =
  | { status: 'idle' }
  | { status: 'loading'; seq: number; label: string; request: StudentPlaybackRequest; autoplay: boolean }
  | { status: 'ready'; seq: number; label: string; request: StudentPlaybackRequest; autoplay: boolean; data: StudentPlaybackResponse['playback'] }
  | { status: 'error'; seq: number; label: string; request: StudentPlaybackRequest; autoplay: boolean; error: unknown }

export interface SelectionBubble {
  text: string
  top: number
  left: number
}

export interface CoursePanelState {
  // —— 会话：登录态、课程列表、动作反馈 ——
  status: CoachStatus | null
  statusError: unknown
  /** 登录态与课程列表正在读取（含刷新）。 */
  loading: boolean
  phase: GuestPhase
  authNotice: unknown
  actionError: unknown
  loggingOut: boolean
  courses: StudentCourseSummary[] | null
  coursesError: unknown
  /** 会话代次：显式登录 / 登出 / 回列表 / 刷新都经它重读。 */
  reloadToken: number
  // —— 导航：当前课程、大纲、当前节 ——
  activeCourseId: string | null
  outline: StudentCourseOutline | null
  outlineLoading: boolean
  outlineError: unknown
  outlineReload: number
  target: PanelTarget | null
  section: StudentSection | null
  sectionLoading: boolean
  sectionError: unknown
  sectionReload: number
  // —— 播放与学习进度 ——
  playback: PlaybackState
  activeSegmentId: string | undefined
  /** 本机位置表 / 已看片段表被改写后的重算令牌（模块级内存表不是响应式状态）。 */
  progressTick: number
  // —— 浮层：选中即问气泡、窄屏目录 / 对话抽屉 ——
  selection: SelectionBubble | null
  tocDrawerOpen: boolean
  chatOpen: boolean
}

export type PanelEvent =
  // 会话
  | { type: 'guest/login' }
  | { type: 'session/load' }
  | { type: 'session/loaded'; status: CoachStatus }
  | { type: 'session/failed'; error: unknown }
  | { type: 'session/settled' }
  | { type: 'session/refresh' }
  | { type: 'session/signedIn' }
  | { type: 'session/left'; notice: unknown }
  | { type: 'courses/loaded'; courses: StudentCourseSummary[] }
  | { type: 'courses/failed'; error: unknown }
  | { type: 'courses/clear' }
  | { type: 'logout/start' }
  | { type: 'logout/failed'; error: unknown }
  | { type: 'logout/done' }
  | { type: 'auth/unauthorized'; error: unknown }
  | { type: 'action/error'; error: unknown }
  // 导航
  | { type: 'course/show'; courseId: string; clearTarget?: boolean }
  | { type: 'course/open'; courseId: string; target: PanelTarget | null }
  | { type: 'course/close' }
  | { type: 'outline/load' }
  | { type: 'outline/loaded'; course: StudentCourseOutline }
  | { type: 'outline/failed'; error: unknown }
  | { type: 'outline/settled' }
  | { type: 'outline/clear' }
  | { type: 'outline/reload' }
  | { type: 'target/set'; target: PanelTarget }
  | { type: 'target/clear' }
  | { type: 'target/course'; nonce: number; courseId: string }
  | { type: 'section/open'; courseId?: string; target: PanelTarget }
  | { type: 'section/load' }
  | { type: 'section/loaded'; section: StudentSection }
  | { type: 'section/failed'; error: unknown }
  | { type: 'section/reload' }
  | { type: 'reader/clear' }
  | { type: 'reader/reset' }
  // 播放与进度
  | { type: 'playback/load'; seq: number; label: string; request: StudentPlaybackRequest; autoplay: boolean }
  | { type: 'playback/ready'; seq: number; data: StudentPlaybackResponse['playback'] }
  | { type: 'playback/failed'; seq: number; error: unknown }
  | { type: 'progress/applied'; progress: StudentProgress }
  | { type: 'progress/tick' }
  // 浮层
  | { type: 'selection/set'; bubble: SelectionBubble }
  | { type: 'selection/move'; top: number; left: number }
  | { type: 'selection/clear' }
  | { type: 'drawer/toc'; open: boolean }
  | { type: 'drawer/chat'; open: boolean }
  | { type: 'drawer/closeAll' }

export const initialPanelState: CoursePanelState = {
  status: null,
  statusError: null,
  loading: true,
  phase: 'welcome',
  authNotice: null,
  actionError: null,
  loggingOut: false,
  courses: null,
  coursesError: null,
  reloadToken: 0,
  activeCourseId: null,
  outline: null,
  outlineLoading: false,
  outlineError: null,
  outlineReload: 0,
  target: null,
  section: null,
  sectionLoading: false,
  sectionError: null,
  sectionReload: 0,
  playback: { status: 'idle' },
  activeSegmentId: undefined,
  progressTick: 0,
  selection: null,
  tocDrawerOpen: false,
  chatOpen: false,
}

const IDLE_PLAYBACK: PlaybackState = { status: 'idle' }

/** 清掉「正在读某一节」的全部瞬时状态（回列表、切课、登出、权限变化共用）。 */
function resetReader(state: CoursePanelState): CoursePanelState {
  return {
    ...state,
    target: null,
    section: null,
    sectionError: null,
    sectionLoading: false,
    playback: IDLE_PLAYBACK,
    activeSegmentId: undefined,
    selection: null,
    tocDrawerOpen: false,
    chatOpen: false,
  }
}

/** 把云端回的学习进度并进大纲（只动同一门课、同一节；没变化就原样返回）。 */
function applyProgress(state: CoursePanelState, progress: StudentProgress): CoursePanelState {
  const previous = state.outline
  if (previous === null || previous.id !== progress.courseId) return state
  let changed = false
  const chapters = previous.chapters.map((chapter) => ({
    ...chapter,
    sections: chapter.sections.map((item) => {
      if (item.id !== progress.sectionId) return item
      const positionMs = Math.max(item.positionMs, progress.positionMs)
      if (item.completed === progress.completed && item.positionMs === positionMs) return item
      changed = true
      return { ...item, completed: progress.completed, positionMs }
    }),
  }))
  return changed ? { ...state, outline: { ...previous, chapters } } : state
}

export function panelReducer(state: CoursePanelState, event: PanelEvent): CoursePanelState {
  switch (event.type) {
    // —— 会话 ——
    case 'guest/login':
      return state.phase === 'login' ? state : { ...state, phase: 'login' }
    case 'session/load':
      return { ...state, loading: true, statusError: null }
    case 'session/loaded':
      return { ...state, status: event.status }
    case 'session/failed':
      return { ...state, statusError: event.error, loading: false }
    case 'session/settled':
      return state.loading ? { ...state, loading: false } : state
    case 'session/refresh':
      return {
        ...state,
        actionError: null,
        reloadToken: state.reloadToken + 1,
        outlineReload: state.activeCourseId === null ? state.outlineReload : state.outlineReload + 1,
      }
    case 'session/signedIn':
      return { ...state, authNotice: null, reloadToken: state.reloadToken + 1 }
    case 'session/left':
      return resetReader({
        ...state,
        authNotice: event.notice,
        phase: 'login',
        status: state.status === null ? null : { ...state.status, signedIn: false },
        courses: null,
        coursesError: null,
        activeCourseId: null,
        outline: null,
        outlineError: null,
        outlineLoading: false,
        actionError: null,
      })
    case 'courses/loaded':
      return { ...state, courses: event.courses, coursesError: null }
    case 'courses/failed':
      return { ...state, coursesError: event.error }
    case 'courses/clear':
      return state.courses === null && state.coursesError === null
        ? state
        : { ...state, courses: null, coursesError: null }
    case 'logout/start':
      return { ...state, loggingOut: true, actionError: null }
    case 'logout/failed':
      return { ...state, actionError: event.error }
    case 'logout/done':
      return state.loggingOut ? { ...state, loggingOut: false } : state
    case 'auth/unauthorized':
      // 课程权限被取消：登录态保留，离开课程并回未开通提示（重新检查后可再进入）。
      return resetReader({ ...state, courses: null, coursesError: event.error, activeCourseId: null })
    case 'action/error':
      return { ...state, actionError: event.error }

    // —— 导航 ——
    case 'course/show':
      return {
        ...state,
        activeCourseId: event.courseId,
        ...(event.clearTarget === true ? { target: null } : {}),
      }
    case 'course/open':
      return resetReader({ ...state, activeCourseId: event.courseId, target: event.target })
    case 'course/close':
      return { ...resetReader(state), courses: null, activeCourseId: null, reloadToken: state.reloadToken + 1 }
    case 'outline/load':
      return { ...state, outlineLoading: true, outlineError: null, outline: null }
    case 'outline/loaded':
      return { ...state, outline: event.course }
    case 'outline/failed':
      return { ...state, outlineError: event.error }
    case 'outline/settled':
      return state.outlineLoading ? { ...state, outlineLoading: false } : state
    case 'outline/clear':
      return state.outline === null ? state : { ...state, outline: null }
    case 'outline/reload':
      return { ...state, outlineReload: state.outlineReload + 1 }
    case 'target/set':
      return { ...state, target: event.target }
    case 'target/clear':
      return state.target === null ? state : { ...state, target: null }
    case 'target/course':
      // 只给「只带了 sectionId」的打开目标补上课程；目标已经换了（nonce 不同）就不动。
      return state.target === null ||
        state.target.nonce !== event.nonce ||
        state.target.courseId !== undefined
        ? state
        : { ...state, target: { ...state.target, courseId: event.courseId } }
    case 'section/open':
      return {
        ...state,
        tocDrawerOpen: false,
        activeCourseId: event.courseId ?? state.activeCourseId,
        target: event.target,
      }
    case 'section/load':
      return {
        ...state,
        sectionLoading: true,
        sectionError: null,
        section: null,
        playback: IDLE_PLAYBACK,
        activeSegmentId: undefined,
        selection: null,
      }
    case 'section/loaded':
      return { ...state, section: event.section, sectionLoading: false }
    case 'section/failed':
      return { ...state, sectionError: event.error, sectionLoading: false }
    case 'section/reload':
      return { ...state, sectionReload: state.sectionReload + 1 }
    case 'reader/clear':
      return { ...state, section: null, playback: IDLE_PLAYBACK, activeSegmentId: undefined }
    case 'reader/reset':
      return resetReader(state)

    // —— 播放与进度 ——
    case 'playback/load':
      return {
        ...state,
        activeSegmentId: event.request.segmentId,
        playback: {
          status: 'loading',
          seq: event.seq,
          label: event.label,
          request: event.request,
          autoplay: event.autoplay,
        },
      }
    case 'playback/ready':
    case 'playback/failed': {
      // 迟到的结果（已经换节 / 换了片段）直接丢弃。
      const current = state.playback
      if (current.status === 'idle' || current.seq !== event.seq) return state
      return {
        ...state,
        playback:
          event.type === 'playback/ready'
            ? { status: 'ready', seq: current.seq, label: current.label, request: current.request, autoplay: current.autoplay, data: event.data }
            : { status: 'error', seq: current.seq, label: current.label, request: current.request, autoplay: current.autoplay, error: event.error },
      }
    }
    case 'progress/applied':
      return applyProgress(state, event.progress)
    case 'progress/tick':
      return { ...state, progressTick: state.progressTick + 1 }

    // —— 浮层 ——
    case 'selection/set':
      return { ...state, selection: event.bubble }
    case 'selection/move':
      return state.selection === null
        ? state
        : { ...state, selection: { text: state.selection.text, top: event.top, left: event.left } }
    case 'selection/clear':
      return state.selection === null ? state : { ...state, selection: null }
    case 'drawer/toc':
      return state.tocDrawerOpen === event.open ? state : { ...state, tocDrawerOpen: event.open }
    case 'drawer/chat':
      return state.chatOpen === event.open ? state : { ...state, chatOpen: event.open }
    case 'drawer/closeAll':
      return state.tocDrawerOpen || state.chatOpen
        ? { ...state, tocDrawerOpen: false, chatOpen: false }
        : state
  }
}

/** 已登录（拿到登录态且为真）。 */
export function isSignedIn(state: CoursePanelState): boolean {
  return state.status?.signedIn === true
}

/** 已登录但没有课程权限：账号摘要或课程接口任一报未开通都落未开通提示。 */
export function isLocked(state: CoursePanelState, courseAccess: boolean | undefined): boolean {
  if (!isSignedIn(state)) return false
  return (
    courseAccess === false ||
    (state.coursesError instanceof ApiError && state.coursesError.code === 'account_not_authorized')
  )
}
