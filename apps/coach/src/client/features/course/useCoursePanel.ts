import { useCallback, useMemo, useReducer, useRef } from 'react'
import type { RefObject } from 'react'
import type { StudentClip, StudentSection } from '@trend-suite/contracts'
import type { Translate } from '../../lib/errors.js'
import { widgetFiguresOf } from '../../lib/widgets.js'
import { abortChatStreams } from '../chat/chat-store.js'
import { flatSections, sectionNeighbors, splitLessonWidgets } from './course.js'
import { useCourseStore } from './useCourseStore.js'
import { courseStats, deckDocOf, hasBody, parseSectionAst, sectionMetaOf } from './courseView.js'
import type { PanelContext } from './panelContext.js'
import type { CoursePanelModel } from './panelModel.js'
import { initialPanelState, isLocked, isSignedIn, panelReducer } from './panelState.js'
import { usePanelDrawers } from './usePanelDrawers.js'
import { usePanelReader } from './usePanelReader.js'
import { usePanelSession } from './usePanelSession.js'
import type { PanelLayoutController } from './usePanelLayout.js'

/**
 * 课程主面板的装配点：状态迁移在 panelState.ts 的 reducer，副作用按职责分在
 * usePanelSession（会话）、usePanelDrawers（目录 / 对话开合）、usePanelReader（阅读与播放），
 * 这里创建共享上下文并把状态算成视图模型。CoursePanel.tsx 只渲染这个模型。
 *
 * @param readRef 阅读区容器：换节后回到顶部、选中即问判断选区是否在阅读区内。
 */
export function useCoursePanel(
  t: Translate,
  panel: PanelLayoutController,
  readRef: RefObject<HTMLElement | null>,
): CoursePanelModel {
  const { account } = useCourseStore()
  const [state, dispatch] = useReducer(panelReducer, initialPanelState)
  const { activeCourseId, outline, target, section, courses, chatOpen, tocDrawerOpen } = state

  const sectionRef = useRef<StudentSection | null>(null)
  sectionRef.current = section
  const selectionRef = useRef<string | null>(null)
  /** 「问本节 / 选中即问」写进输入框的选中文本：发送前作为对话上下文带给云端。 */
  const askSelectionRef = useRef<string | null>(null)
  const selectionTimer = useRef<number | undefined>(undefined)
  /** 播放请求序号：换节 / 卸载后迟到的播放结果直接丢弃。 */
  const playbackToken = useRef(0)
  const nonceRef = useRef(0)
  const resolvingNonceRef = useRef<number | null>(null)
  const nextNonce = useCallback((): number => ++nonceRef.current, [])

  /** 清掉当前课 / 节相关的瞬时状态（回列表、切课、权限变化共用）。 */
  const resetSection = useCallback((): void => {
    selectionRef.current = null
    askSelectionRef.current = null
    abortChatStreams()
    dispatch({ type: 'reader/reset' })
  }, [])

  // 每次渲染新建的上下文对象不进任何 effect 的依赖表（各 hook 只解构稳定引用与当前状态值）。
  const ctx: PanelContext = {
    state,
    dispatch,
    t,
    panel,
    readRef,
    sectionRef,
    selectionRef,
    askSelectionRef,
    selectionTimer,
    playbackToken,
    nonceRef,
    resolvingNonceRef,
    nextNonce,
    resetSection,
  }
  const session = usePanelSession(ctx)
  const drawers = usePanelDrawers(ctx)
  const reader = usePanelReader(ctx, {
    onAuthFailure: session.handleAuthFailure,
    revealChat: drawers.revealChat,
  })

  // —— 派生：状态算成视图模型 ——

  const signedIn = isSignedIn(state)
  const locked = isLocked(state, account?.courseAccess)
  const sectionAst = useMemo(() => parseSectionAst(section), [section])
  const lessonWidgets = useMemo(
    () => splitLessonWidgets(sectionAst, section?.widgets ?? []),
    [sectionAst, section],
  )
  const widgetFigures = useMemo(() => widgetFiguresOf(section?.figures ?? []), [section])
  const flat = useMemo(() => (outline === null ? [] : flatSections(outline)), [outline])
  const usingOutline = outline !== null && outline.id === activeCourseId
  const hasToc = usingOutline && outline !== null && outline.chapters.length > 0
  const inCourse = activeCourseId !== null
  const activeSummary = courses?.find((course) => course.id === activeCourseId) ?? null
  const stats = courseStats(outline, activeCourseId, activeSummary)
  const currentFlat = section === null ? undefined : flat.find((item) => item.section.id === section.id)
  const sectionMeta =
    section === null
      ? []
      : sectionMetaOf(t, section, currentFlat?.section.completed === true, lessonWidgets.quizzes.length)
  const courseTitle =
    activeCourseId === null
      ? ''
      : activeSummary?.title ?? (usingOutline && outline !== null ? outline.title : '')
  const chapterTitle = currentFlat?.chapterTitle ?? (section === null ? '' : section.courseTitle)
  const currentSectionId = section?.id ?? target?.sectionId
  const sectionTitle = section?.title ?? ''
  const neighbors = outline !== null && section !== null ? sectionNeighbors(outline, section.id) : undefined

  const chatCollapsed = panel.layout.chatCollapsed
  const desktop = panel.desktop
  const chatShown = desktop ? !chatCollapsed : chatOpen
  const tocCollapsed = panel.layout.tocCollapsed
  const tocDesktop = panel.tocDesktop
  const tocShown = hasToc && (tocDesktop ? !tocCollapsed : tocDrawerOpen)
  const playback = state.playback

  const playClip = useCallback(
    (clip: StudentClip): void => {
      if (section === null) return
      void reader.runPlayback(
        section,
        { courseId: section.courseId, segmentId: clip.segmentId },
        clip.label,
        true,
      )
    },
    [section, reader],
  )

  return {
    boot: {
      failed: state.statusError !== null,
      error: state.statusError,
      onRetry: session.onRefresh,
    },
    guest: {
      phase: state.phase,
      status: state.status,
      notice: state.authNotice,
      onStart: () => dispatch({ type: 'guest/login' }),
      onSignedIn: session.onSignedIn,
      onReload: session.onRefresh,
    },
    locked: {
      username: account?.username ?? '',
      checking: state.loading,
      loggingOut: state.loggingOut,
      onRecheck: session.onRecheck,
      onLogout: () => void session.onLogout(),
    },
    signedIn,
    isLocked: locked,
    header: {
      inCourse,
      courseTitle,
      sectionTitle,
      stats,
      loading: state.loading,
      loggingOut: state.loggingOut,
      account,
      toc: { available: hasToc, shown: tocShown },
      chat: {
        available: inCourse,
        shown: chatShown,
        title: desktop
          ? chatCollapsed
            ? t('layout.expandChat')
            : t('layout.collapseChat')
          : t('chat.title'),
      },
      onBackToList: reader.backToList,
      onCourseCrumb: drawers.scrollToToc,
      onRefresh: session.onRefresh,
      onToggleToc: drawers.toggleTocPanel,
      onToggleChat: drawers.toggleChatPanel,
      onLogout: () => void session.onLogout(),
    },
    body: {
      inCourse,
      panel,
      gridTemplate: panel.gridTemplate(inCourse, hasToc),
      resizing: panel.resizing,
      tocDrawerOpen,
      chatOpen,
      toc: {
        available: hasToc,
        open: tocShown,
        collapsed: tocDesktop && tocCollapsed,
        outline,
        currentSectionId,
      },
      reader: {
        actionError: state.actionError,
        section,
        sectionNumber: currentFlat?.number,
        sectionCompleted: currentFlat?.section.completed === true,
        chapterTitle,
        sectionMeta,
        courseTitle,
        playback,
        activeSegmentId: state.activeSegmentId,
        deckDoc: deckDocOf(section),
        hasBody: hasBody(section),
        interactive: lessonWidgets.interactive,
        quizzes: lessonWidgets.quizzes,
        widgetFigures,
        prev: neighbors?.prev,
        next: neighbors?.next,
        sectionLoading: state.sectionLoading,
        sectionError: state.sectionError,
        outlineLoading: state.outlineLoading,
        outlineError: state.outlineError,
        outlineEmpty: usingOutline && outline !== null && outline.chapters.length === 0,
        onAskSection: reader.askAboutSection,
        onRetryPlayback: () => {
          if (section === null || playback.status === 'idle') return
          void reader.runPlayback(section, playback.request, playback.label, playback.autoplay)
        },
        onClipProgress: (positionMs) => {
          if (section === null || playback.status === 'idle') return
          reader.handleClipProgress(section, positionMs, playback.request.segmentId)
        },
        onPlayClip: playClip,
        onOpenSection: (courseId, sectionId) => reader.openSection(courseId, sectionId),
        onRetrySection: () => dispatch({ type: 'section/reload' }),
        onRetryOutline: () => dispatch({ type: 'outline/reload' }),
      },
      chat: {
        courseId: activeCourseId,
        sectionTitle: section?.title ?? null,
        collapsed: desktop && chatCollapsed,
        buildContext: reader.buildChatContext,
        onQuestionSent: reader.onQuestionSent,
        onAuthFailure: session.handleAuthFailure,
        onRequestClose: () => dispatch({ type: 'drawer/chat', open: false }),
      },
      chatWidth: panel.layout.chatWidth,
      selection: state.selection,
      list: {
        items: courses,
        loading: state.loading,
        error: state.coursesError,
        onOpen: reader.openCourse,
        onRetry: session.onRefresh,
      },
      onHome: reader.backToList,
      onToggleToc: drawers.toggleTocPanel,
      onSelectSection: reader.openSection,
      onBackdropClick: () => dispatch({ type: 'drawer/closeAll' }),
      onResizerKeyDown: drawers.onResizerKeyDown,
      onAskSelection: reader.askWithSelection,
    },
  }
}
