import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import type {
  SessionUser,
  StudentClip,
  StudentCourseOutline,
  StudentCourseSummary,
  StudentQaContext,
  StudentSection,
  WidgetView,
} from '@trend-suite/contracts'
import type { WidgetFigure } from '@trend-suite/widgets'
import type { CoachStatus } from '../../../shared/model.js'
import type { FlatSection } from './course.js'
import type { CourseJump } from './courseStore.js'
import type { GuestPhase, PlaybackState, SelectionBubble } from './panelState.js'
import type { PanelLayoutController } from './usePanelLayout.js'

/**
 * 课程主面板的视图模型：useCoursePanel 把状态机的状态与动作装配成下面这几组，
 * 视图组件只读模型、只回调动作——组件里不再有状态、请求与副作用。
 * 每个视图只声明自己用得到的字段（接口隔离），模型由 hook 统一装配。
 */

export interface CourseHeaderModel {
  inCourse: boolean
  courseTitle: string
  sectionTitle: string
  stats: { total: number; done: number; pct: number }
  loading: boolean
  loggingOut: boolean
  account: SessionUser | null
  toc: { available: boolean; shown: boolean }
  chat: { available: boolean; shown: boolean; title: string }
  onBackToList: () => void
  onCourseCrumb: () => void
  onRefresh: () => void
  onToggleToc: () => void
  onToggleChat: () => void
  onLogout: () => void
}

export interface CourseReaderModel {
  actionError: unknown
  section: StudentSection | null
  /** 当前节在目录里的编号（1.2）；大纲未就绪时为 undefined。 */
  sectionNumber: string | undefined
  sectionCompleted: boolean
  chapterTitle: string
  sectionMeta: string[]
  courseTitle: string
  playback: PlaybackState
  activeSegmentId: string | undefined
  /** 页版节的整页文档（服务端装配）；文章版节为 null。 */
  deckDoc: string | null
  hasBody: boolean
  interactive: WidgetView[]
  quizzes: WidgetView[]
  widgetFigures: Map<string, WidgetFigure>
  prev: FlatSection | undefined
  next: FlatSection | undefined
  sectionLoading: boolean
  sectionError: unknown
  outlineLoading: boolean
  outlineError: unknown
  /** 大纲已就绪但这门课一节都没有。 */
  outlineEmpty: boolean
  onAskSection: () => void
  onRetryPlayback: () => void
  onClipProgress: (positionMs: number) => void
  onPlayClip: (clip: StudentClip) => void
  onOpenSection: (courseId: string, sectionId: string) => void
  onRetrySection: () => void
  onRetryOutline: () => void
}

export interface CourseChatModel {
  courseId: string | null
  sectionTitle: string | null
  collapsed: boolean
  buildContext: () => StudentQaContext | null
  onQuestionSent: () => void
  onAuthFailure: (error: unknown) => boolean
  onRequestClose: () => void
}

export interface CourseListModel {
  items: StudentCourseSummary[] | null
  loading: boolean
  error: unknown
  onOpen: (courseId: string) => void
  onRetry: () => void
}

export interface CourseBodyModel {
  inCourse: boolean
  panel: PanelLayoutController
  gridTemplate: string
  resizing: boolean
  tocDrawerOpen: boolean
  chatOpen: boolean
  toc: {
    available: boolean
    open: boolean
    collapsed: boolean
    outline: StudentCourseOutline | null
    currentSectionId: string | undefined
  }
  reader: CourseReaderModel
  chat: CourseChatModel
  chatWidth: number
  selection: SelectionBubble | null
  list: CourseListModel
  onHome: () => void
  onToggleToc: () => void
  onSelectSection: (courseId: string, sectionId: string, jump?: CourseJump) => void
  onBackdropClick: () => void
  onResizerKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void
  onAskSelection: () => void
}

export interface CoursePanelModel {
  /** 登录态尚未读到：启动占位 / 读取失败。 */
  boot: { failed: boolean; error: unknown; onRetry: () => void }
  guest: {
    phase: GuestPhase
    /** 登录态已读到（非空）才会走到未登录分支。 */
    status: CoachStatus | null
    notice: unknown
    onStart: () => void
    onSignedIn: () => void
    onReload: () => void
  }
  locked: {
    username: string
    checking: boolean
    loggingOut: boolean
    onRecheck: () => void
    onLogout: () => void
  }
  signedIn: boolean
  isLocked: boolean
  header: CourseHeaderModel
  body: CourseBodyModel
}
