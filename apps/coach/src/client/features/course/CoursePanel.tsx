import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  StudentCourseListResponse,
  StudentCourseOutline,
  StudentCourseOutlineResponse,
  StudentCourseSummary,
  StudentPlaybackRequest,
  StudentPlaybackResponse,
  StudentProgress,
  StudentProgressResponse,
  StudentQaContext,
  StudentSection,
  StudentSectionResponse,
} from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { WidgetHost } from '@trend-suite/widgets'
import { DeckFrame } from '@trend-suite/widgets'
import type { CoachStatus } from '../../../shared/model.js'
import { ApiError, apiRequest } from '../../lib/api.js'
import { buildAskPrompt } from '../chat/ask-prompt.js'
import { AccountMenu } from '../shell/AccountMenu.js'
import { AppearanceButton } from '../shell/AppearanceButton.js'
import { ChatPanel } from '../chat/ChatPanel.js'
import { abortChatStreams, resetChatStore, setPrefill } from '../chat/chat-store.js'
import { ClipPlayer } from '../reader/ClipPlayer.js'
import { flatSections, sectionNeighbors, splitLessonWidgets } from './course.js'
import {
  bumpAuthEpoch,
  clearAccount,
  clearLastLocation,
  clearStoredPositions,
  consumeOpenRequest,
  countWatched,
  getLastLocation,
  getStoredPosition,
  loadAccount,
  markWatched,
  postStudyContext,
  rememberLocation,
  setStoredPosition,
  useCourseStore,
} from './courseStore.js'
import type { CourseJump } from './courseStore.js'
import { CourseListView } from './CourseListView.js'
import { CourseToc, COURSE_TOC_ID } from './CourseToc.js'
import { DslBody } from '../reader/DslBody.js'
import { errorText, isAuthError } from '../../lib/errors.js'
import type { Translate } from '../../lib/errors.js'
import { formatClock } from '../../lib/format.js'
import { CHAT_MAX_WIDTH, CHAT_MIN_WIDTH, CHAT_WIDTH_VAR } from './layout.js'
import { LockedView } from '../auth/LockedView.js'
import { LoginView } from '../auth/LoginView.js'
import { MenuRail } from '../shell/MenuRail.js'
import {
  BrandMark,
  ChevronLeftIcon,
  ChevronRightIcon,
  InfoIcon,
  LogoutIcon,
  PanelLeftIcon,
  PanelRightIcon,
  RefreshIcon,
  SparkIcon,
} from '../../lib/icons.js'
import { COACH_CSS } from '../../styles.js'
import type { BrandThemeController } from '../shell/theme.js'
import { ErrorPanel, Footer, LoadingLine, useHostTheme } from '../../lib/ui.js'
import { usePanelLayout } from './usePanelLayout.js'
import { WelcomeView } from '../auth/WelcomeView.js'
import { widgetFiguresOf } from '../../lib/widgets.js'

const WIDGETS_ANCHOR_ID = 'tc-widgets'
const QUIZ_ANCHOR_ID = 'tc-quiz'
const CHAT_PANEL_ID = 'tc-course-chat'
/** 键盘调宽对话栏：每按一次移动 16px。 */
const CHAT_RESIZE_STEP = 16

/** 未登录时的两个页面：启动页（介绍趋势交易理论）→ 登录 / 注册页。 */
type GuestPhase = 'welcome' | 'login'

interface PanelTarget {
  courseId?: string
  sectionId: string
  jump?: CourseJump
  nonce: number
}

type PlaybackState =
  | { status: 'idle' }
  | { status: 'loading'; seq: number; label: string; request: StudentPlaybackRequest; autoplay: boolean }
  | { status: 'ready'; seq: number; label: string; request: StudentPlaybackRequest; autoplay: boolean; data: StudentPlaybackResponse['playback'] }
  | { status: 'error'; seq: number; label: string; request: StudentPlaybackRequest; autoplay: boolean; error: unknown }

interface SelectionBubble {
  text: string
  top: number
  left: number
}

function buildQaContext(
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

function bubblePosition(rect: DOMRect): { top: number; left: number } {
  const left = Math.min(Math.max(rect.left + rect.width / 2, 76), Math.max(76, window.innerWidth - 76))
  const top = rect.top >= 64 ? rect.top - 44 : rect.bottom + 10
  return { top, left }
}

export interface CoursePanelProps {
  t: Translate
  /** 外观三态（明亮 / 暗黑 / 跟随系统）；宿主主题服务缺席时为 null。 */
  appearance: BrandThemeController | null
}

/**
 * 学员端主面板，按登录态与权限分四页：
 * - 未登录：启动页 → 登录 / 注册页（用户名 + 口令，不用设备码）；
 * - 已登录未开通课程权限：未开通提示（不展示课程）；
 * - 已开通：我的课程列表（落地页）→ 课程页（功能菜单栏 / 课程目录侧栏 / 阅读区 / 伴学对话栏）。
 * 提问在对话栏原地完成（面板内 SSE 流式问答）；引用回跳经 courseStore 的 openRequest 驱动定位与播放。
 */
export function CoursePanel({ t, appearance }: CoursePanelProps): React.ReactElement {
  const { openRequest, authEpoch, account } = useCourseStore()
  const hostTheme = useHostTheme()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const panel = usePanelLayout(rootRef, bodyRef)

  const [reloadToken, setReloadToken] = useState(0)
  const [status, setStatus] = useState<CoachStatus | null>(null)
  const [statusError, setStatusError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const [phase, setPhase] = useState<GuestPhase>('welcome')
  const [authNotice, setAuthNotice] = useState<unknown>(null)
  const [actionError, setActionError] = useState<unknown>(null)
  const [loggingOut, setLoggingOut] = useState(false)
  const [courses, setCourses] = useState<StudentCourseSummary[] | null>(null)
  const [coursesError, setCoursesError] = useState<unknown>(null)
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null)
  const [outline, setOutline] = useState<StudentCourseOutline | null>(null)
  const [outlineLoading, setOutlineLoading] = useState(false)
  const [outlineError, setOutlineError] = useState<unknown>(null)
  const [outlineReload, setOutlineReload] = useState(0)
  const [target, setTarget] = useState<PanelTarget | null>(null)
  const [section, setSection] = useState<StudentSection | null>(null)
  const [sectionLoading, setSectionLoading] = useState(false)
  const [sectionError, setSectionError] = useState<unknown>(null)
  const [sectionReload, setSectionReload] = useState(0)
  const [playback, setPlayback] = useState<PlaybackState>({ status: 'idle' })
  const [activeSegmentId, setActiveSegmentId] = useState<string | undefined>(undefined)
  const [selection, setSelection] = useState<SelectionBubble | null>(null)
  const [tocDrawerOpen, setTocDrawerOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [, setPositionTick] = useState(0)
  const [, setWatchedTick] = useState(0)

  const readRef = useRef<HTMLDivElement | null>(null)
  const sectionRef = useRef<StudentSection | null>(null)
  sectionRef.current = section
  const selectionRef = useRef<string | null>(null)
  /** 「问本节 / 选中即问」写进输入框的选中文本：发送前作为对话上下文带给云端。 */
  const askSelectionRef = useRef<string | null>(null)
  const selectionTimer = useRef<number | undefined>(undefined)
  const playbackToken = useRef(0)
  const nonceRef = useRef(0)
  const resolvingNonceRef = useRef<number | null>(null)

  const postCurrentContext = useCallback((selected: string | null): void => {
    const current = sectionRef.current
    if (current === null) return
    const position = getStoredPosition(current.courseId, current.id) ?? 0
    postStudyContext(buildQaContext(current, position, selected))
  }, [])

  /** 清掉当前课 / 节相关的瞬时状态（回列表、切课、权限变化共用）。 */
  const resetSectionState = useCallback((): void => {
    setTarget(null)
    setSection(null)
    setSectionError(null)
    setSectionLoading(false)
    setPlayback({ status: 'idle' })
    setActiveSegmentId(undefined)
    setSelection(null)
    setTocDrawerOpen(false)
    selectionRef.current = null
    askSelectionRef.current = null
    setChatOpen(false)
    abortChatStreams()
  }, [])

  const leaveSignedInState = useCallback(
    (notice: unknown): void => {
      setAuthNotice(notice)
      setPhase('login')
      setStatus((previous) => (previous === null ? null : { ...previous, signedIn: false }))
      setCourses(null)
      setCoursesError(null)
      setActiveCourseId(null)
      setOutline(null)
      setOutlineError(null)
      setOutlineLoading(false)
      resetSectionState()
      setActionError(null)
      resetChatStore()
      clearAccount()
      postStudyContext(null)
      clearLastLocation()
      clearStoredPositions()
    },
    [resetSectionState],
  )

  const handleAuthFailure = useCallback(
    (error: unknown): boolean => {
      if (isAuthError(error)) {
        leaveSignedInState(error)
        return true
      }
      if (error instanceof ApiError && error.code === 'account_not_authorized') {
        // 课程权限被取消：登录态保留，离开课程并回未开通提示（重新检查后可再进入）。
        setCourses(null)
        setCoursesError(error)
        setActiveCourseId(null)
        resetSectionState()
        return true
      }
      return false
    },
    [leaveSignedInState, resetSectionState],
  )

  const runPlayback = useCallback(
    async (
      owner: StudentSection,
      request: StudentPlaybackRequest,
      label: string,
      autoplay: boolean,
    ): Promise<void> => {
      const seq = ++playbackToken.current
      setActiveSegmentId(request.segmentId)
      setPlayback({ status: 'loading', seq, label, request, autoplay })
      try {
        const response = await apiRequest<StudentPlaybackResponse>(
          `/sections/${encodeURIComponent(owner.id)}/playback`,
          { method: 'POST', body: request },
        )
        if (seq !== playbackToken.current) return
        setPlayback({ status: 'ready', seq, label, request, autoplay, data: response.playback })
      } catch (failure) {
        if (seq !== playbackToken.current) return
        if (handleAuthFailure(failure)) return
        setPlayback({ status: 'error', seq, label, request, autoplay, error: failure })
      }
    },
    [handleAuthFailure],
  )

  const applyProgress = useCallback((progress: StudentProgress): void => {
    setOutline((previous) => {
      if (previous === null || previous.id !== progress.courseId) return previous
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
      return changed ? { ...previous, chapters } : previous
    })
  }, [])

  const handleClipProgress = useCallback(
    (owner: StudentSection, positionMs: number, segmentId: string | undefined): void => {
      setStoredPosition(owner.courseId, owner.id, positionMs)
      setPositionTick((value) => value + 1)
      postStudyContext(buildQaContext(owner, positionMs, selectionRef.current))
      if (segmentId !== undefined) {
        const clip = owner.clips.find((item) => item.segmentId === segmentId)
        if (clip !== undefined && positionMs >= clip.toMs - 30) {
          markWatched(owner.courseId, owner.id, segmentId)
          setWatchedTick((value) => value + 1)
        }
      }
      void apiRequest<StudentProgressResponse>('/progress', {
        method: 'POST',
        body: { courseId: owner.courseId, sectionId: owner.id, positionMs },
      })
        .then((response) => applyProgress(response.progress))
        .catch((failure) => {
          handleAuthFailure(failure)
        })
    },
    [applyProgress, handleAuthFailure],
  )

  // 1) 登录态与课程列表；显式登录/登出、回列表都经 reloadToken 重读。
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setStatusError(null)
    void (async () => {
      try {
        const next = await apiRequest<CoachStatus>('/status')
        if (cancelled) return
        setStatus(next)
        if (!next.signedIn) {
          setCourses(null)
          setCoursesError(null)
          setLoading(false)
          return
        }
        try {
          const response = await apiRequest<StudentCourseListResponse>('/courses')
          if (cancelled) return
          setCourses(response.courses)
          setCoursesError(null)
        } catch (failure) {
          if (cancelled) return
          if (!handleAuthFailure(failure)) setCoursesError(failure)
        }
        if (!cancelled) setLoading(false)
      } catch (error) {
        if (cancelled) return
        setStatusError(error)
        setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [reloadToken, authEpoch, handleAuthFailure])

  // 2) 对话栏引用芯片 / 相邻知识点发来的打开请求（切面板由调用方完成）：直达课程页的某一节。
  useEffect(() => {
    if (openRequest === null) return
    consumeOpenRequest(openRequest.seq)
    setChatOpen(false)
    if (openRequest.sectionId === undefined) {
      if (openRequest.courseId !== undefined) {
        setActiveCourseId(openRequest.courseId)
        setTarget(null)
      }
      return
    }
    if (openRequest.courseId !== undefined) setActiveCourseId(openRequest.courseId)
    setTarget({
      ...(openRequest.courseId === undefined ? {} : { courseId: openRequest.courseId }),
      sectionId: openRequest.sectionId,
      ...(openRequest.jump === undefined ? {} : { jump: openRequest.jump }),
      nonce: ++nonceRef.current,
    })
  }, [openRequest])

  // 3) 目录：按当前课程读大纲，并把云端保存的学习位置灌入本机位置表。
  useEffect(() => {
    if (activeCourseId === null) {
      setOutline(null)
      return
    }
    let cancelled = false
    setOutlineLoading(true)
    setOutlineError(null)
    setOutline(null)
    void (async () => {
      try {
        const response = await apiRequest<StudentCourseOutlineResponse>(
          `/courses/${encodeURIComponent(activeCourseId)}`,
        )
        if (cancelled) return
        for (const chapter of response.course.chapters) {
          for (const item of chapter.sections) {
            if (
              getStoredPosition(response.course.id, item.id) === undefined &&
              item.positionMs > 0
            ) {
              setStoredPosition(response.course.id, item.id, item.positionMs)
            }
          }
        }
        setOutline(response.course)
      } catch (failure) {
        if (cancelled) return
        if (!handleAuthFailure(failure)) setOutlineError(failure)
      } finally {
        if (!cancelled) setOutlineLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [activeCourseId, outlineReload, handleAuthFailure])

  // 4) 大纲加载后若还没有当前节（从列表进课 / 切课）：自动选第一节未学完的节。
  useEffect(() => {
    if (outline === null || outline.id !== activeCourseId) return
    if (target !== null && (target.courseId === undefined || target.courseId === outline.id)) {
      return
    }
    const flat = flatSections(outline)
    const next = flat.find((item) => !item.section.completed) ?? flat[0]
    if (next === undefined) {
      setTarget(null)
      return
    }
    setTarget({
      courseId: outline.id,
      sectionId: next.section.id,
      nonce: ++nonceRef.current,
    })
  }, [outline, activeCourseId, target])

  // 5) 打开目标只带了 sectionId 时（相邻知识点可能没有 courseId）：逐门课找所属课程。
  useEffect(() => {
    if (target === null || target.courseId !== undefined || courses === null) return
    if (outline !== null && flatSections(outline).some((item) => item.section.id === target.sectionId)) {
      setActiveCourseId(outline.id)
      setTarget((previous) =>
        previous === null || previous.nonce !== target.nonce
          ? previous
          : { ...previous, courseId: outline.id },
      )
      return
    }
    if (resolvingNonceRef.current === target.nonce) return
    resolvingNonceRef.current = target.nonce
    const nonce = target.nonce
    const sectionId = target.sectionId
    let cancelled = false
    void (async () => {
      for (const course of courses) {
        try {
          const response = await apiRequest<StudentCourseOutlineResponse>(
            `/courses/${encodeURIComponent(course.id)}`,
          )
          if (cancelled) return
          const found = flatSections(response.course).some(
            (item) => item.section.id === sectionId,
          )
          if (!found) continue
          setActiveCourseId(response.course.id)
          setTarget((previous) =>
            previous === null || previous.nonce !== nonce
              ? previous
              : { ...previous, courseId: response.course.id },
          )
          return
        } catch (failure) {
          if (cancelled) return
          if (isAuthError(failure)) {
            handleAuthFailure(failure)
            return
          }
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [target, courses, outline, handleAuthFailure])

  // 6) 读当前节：中止进行中的对话流，重置片段/选中，写入学习位置与全局上下文。
  useEffect(() => {
    abortChatStreams()
    askSelectionRef.current = null
    if (target === null) {
      setSection(null)
      setPlayback({ status: 'idle' })
      setActiveSegmentId(undefined)
      return
    }
    let cancelled = false
    playbackToken.current += 1
    setSectionLoading(true)
    setSectionError(null)
    setSection(null)
    setPlayback({ status: 'idle' })
    setActiveSegmentId(undefined)
    setSelection(null)
    selectionRef.current = null
    window.getSelection()?.removeAllRanges()
    const nonce = target.nonce
    const requestedCourseId = target.courseId
    const sectionId = target.sectionId
    void (async () => {
      try {
        const query =
          requestedCourseId === undefined
            ? ''
            : `?courseId=${encodeURIComponent(requestedCourseId)}`
        const response = await apiRequest<StudentSectionResponse>(
          `/sections/${encodeURIComponent(sectionId)}${query}`,
        )
        if (cancelled) return
        const loaded = response.section
        setSection(loaded)
        setSectionLoading(false)
        rememberLocation({ courseId: loaded.courseId, sectionId: loaded.id })
        setActiveCourseId((previous) => (previous === loaded.courseId ? previous : loaded.courseId))
        setTarget((previous) =>
          previous === null || previous.nonce !== nonce || previous.courseId !== undefined
            ? previous
            : { ...previous, courseId: loaded.courseId },
        )
        postStudyContext(
          buildQaContext(loaded, getStoredPosition(loaded.courseId, loaded.id) ?? 0, null),
        )
        readRef.current?.scrollTo({ top: 0 })
      } catch (failure) {
        if (cancelled) return
        if (!handleAuthFailure(failure)) {
          setSectionError(failure)
          setSectionLoading(false)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [target?.nonce, sectionReload, handleAuthFailure])

  // 7) 节就绪后：引用回跳自动播引用片段；普通进入只定位到含上次位置的片段（不自动播放）。
  useEffect(() => {
    if (section === null || target === null) return
    const jump = target.jump
    if (jump !== undefined) {
      void runPlayback(
        section,
        { courseId: section.courseId, segmentId: jump.segmentId },
        t('section.citation', { number: jump.number, label: jump.label }),
        true,
      )
      return
    }
    const stored = getStoredPosition(section.courseId, section.id) ?? 0
    const containing = section.clips.find(
      (clip) => clip.playable && stored >= clip.fromMs && stored <= clip.toMs,
    )
    const clip = containing ?? section.clips.find((item) => item.playable)
    if (clip !== undefined) {
      void runPlayback(
        section,
        { courseId: section.courseId, segmentId: clip.segmentId },
        clip.label,
        false,
      )
    }
    // 只在换节/新一次打开目标时触发；runPlayback/t 的闭包随本次节读取生效。
  }, [section?.id, target?.nonce])

  // 8) 选中即问：阅读区内的选区浮出按钮，并把选中文本（≤2000 字，仅本机）写入上下文。
  useEffect(() => {
    if (section === null) return
    const clearSelection = (): void => {
      if (selectionRef.current === null) return
      selectionRef.current = null
      setSelection(null)
      if (selectionTimer.current !== undefined) window.clearTimeout(selectionTimer.current)
      selectionTimer.current = window.setTimeout(() => {
        postCurrentContext(null)
      }, 250)
    }
    const compute = (): void => {
      const read = readRef.current
      const sel = window.getSelection()
      if (read === null || sel === null || sel.isCollapsed || sel.rangeCount === 0) {
        clearSelection()
        return
      }
      const range = sel.getRangeAt(0)
      const anchorNode = range.commonAncestorContainer
      const element =
        anchorNode.nodeType === Node.TEXT_NODE ? anchorNode.parentElement : (anchorNode as Element)
      if (element === null || !read.contains(element)) {
        clearSelection()
        return
      }
      if (element.closest('input, textarea, video, button, [contenteditable="true"]') !== null) {
        clearSelection()
        return
      }
      const text = sel.toString().replace(/\s+/g, ' ').trim().slice(0, 2000)
      if (text.length < 2) {
        clearSelection()
        return
      }
      const { top, left } = bubblePosition(range.getBoundingClientRect())
      selectionRef.current = text
      setSelection({ text, top, left })
      if (selectionTimer.current !== undefined) window.clearTimeout(selectionTimer.current)
      selectionTimer.current = window.setTimeout(() => {
        postCurrentContext(selectionRef.current)
      }, 250)
    }
    const onScroll = (): void => {
      if (selectionRef.current === null) return
      const sel = window.getSelection()
      if (sel === null || sel.isCollapsed || sel.rangeCount === 0) {
        clearSelection()
        return
      }
      const { top, left } = bubblePosition(sel.getRangeAt(0).getBoundingClientRect())
      setSelection((previous) => (previous === null ? previous : { text: previous.text, top, left }))
    }
    document.addEventListener('selectionchange', compute)
    const read = readRef.current
    read?.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      document.removeEventListener('selectionchange', compute)
      read?.removeEventListener('scroll', onScroll)
      if (selectionTimer.current !== undefined) window.clearTimeout(selectionTimer.current)
    }
  }, [section?.id, postCurrentContext])

  useEffect(
    () => () => {
      playbackToken.current += 1
      abortChatStreams()
      if (selectionTimer.current !== undefined) window.clearTimeout(selectionTimer.current)
    },
    [],
  )

  useEffect(() => {
    if (!chatOpen && !tocDrawerOpen) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setChatOpen(false)
        setTocDrawerOpen(false)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [chatOpen, tocDrawerOpen])

  // 换课或回到宽屏时收掉目录抽屉；宽屏目录列的折叠态单独持久化。
  useEffect(() => {
    setTocDrawerOpen(false)
  }, [activeCourseId])

  useEffect(() => {
    if (panel.tocDesktop) setTocDrawerOpen(false)
  }, [panel.tocDesktop])

  useEffect(() => {
    if (panel.desktop) setChatOpen(false)
  }, [panel.desktop])

  const signedIn = status?.signedIn === true
  const locked =
    signedIn &&
    (account?.courseAccess === false ||
      (coursesError instanceof ApiError && coursesError.code === 'account_not_authorized'))
  useEffect(() => {
    if (signedIn) void loadAccount()
  }, [signedIn, authEpoch, reloadToken])

  const handleSignedIn = useCallback((): void => {
    setAuthNotice(null)
    setReloadToken((value) => value + 1)
    bumpAuthEpoch()
  }, [])

  const handleRefresh = (): void => {
    setActionError(null)
    setReloadToken((value) => value + 1)
    if (activeCourseId !== null) setOutlineReload((value) => value + 1)
  }

  /** 未开通提示的「重新检查」：清掉账号缓存后重读登录态与课程列表。 */
  const handleRecheck = (): void => {
    clearAccount()
    handleRefresh()
  }

  const handleLogout = async (): Promise<void> => {
    if (loggingOut) return
    setLoggingOut(true)
    setActionError(null)
    try {
      await apiRequest<{ ok: true }>('/auth/logout', { method: 'POST' })
      leaveSignedInState(null)
      bumpAuthEpoch()
      setReloadToken((value) => value + 1)
    } catch (error) {
      if (!handleAuthFailure(error)) setActionError(error)
    } finally {
      setLoggingOut(false)
    }
  }

  /** 回课程列表：清掉当前课与节，并重读课程列表（进度以云端为准）。 */
  const backToList = (): void => {
    resetSectionState()
    window.getSelection()?.removeAllRanges()
    setCourses(null)
    setActiveCourseId(null)
    setReloadToken((value) => value + 1)
  }

  /** 从列表进课：本次运行内打开过这门课就回到上次那一节，否则等大纲就绪后选第一节未学完的节。 */
  const openCourse = (courseId: string): void => {
    resetSectionState()
    const last = getLastLocation()
    setActiveCourseId(courseId)
    if (last !== null && last.courseId === courseId) {
      setTarget({ courseId, sectionId: last.sectionId, nonce: ++nonceRef.current })
    }
  }

  /** 面包屑点课程名：展开左侧目录，并回到阅读区顶部。 */
  const scrollToToc = (): void => {
    if (panel.tocDesktop) {
      if (panel.layout.tocCollapsed) panel.toggleToc()
    } else {
      setChatOpen(false)
      setTocDrawerOpen(true)
    }
    readRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const toggleTocPanel = (): void => {
    setChatOpen(false)
    if (panel.tocDesktop) panel.toggleToc()
    else setTocDrawerOpen((value) => !value)
  }

  const toggleChatPanel = (): void => {
    setTocDrawerOpen(false)
    if (panel.desktop) panel.toggleChat()
    else setChatOpen((value) => !value)
  }

  /** 提问类动作（问本节 / 选中即问）之后让对话栏可见：桌面端展开折叠，窄屏开抽屉。 */
  const revealChat = (): void => {
    setTocDrawerOpen(false)
    if (panel.desktop) {
      if (panel.layout.chatCollapsed) panel.toggleChat()
    } else {
      setChatOpen(true)
    }
  }

  const onResizerKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const current = panel.layout.chatWidth
    let next: number
    if (event.key === 'ArrowLeft') next = current + CHAT_RESIZE_STEP
    else if (event.key === 'ArrowRight') next = current - CHAT_RESIZE_STEP
    else if (event.key === 'Home') next = CHAT_MIN_WIDTH
    else if (event.key === 'End') next = CHAT_MAX_WIDTH
    else return
    event.preventDefault()
    panel.setChatWidth(next)
  }

  const openSection = (courseId: string, sectionId: string, jump?: CourseJump): void => {
    setTocDrawerOpen(false)
    if (courseId !== activeCourseId) setActiveCourseId(courseId)
    setTarget({
      courseId,
      sectionId,
      ...(jump === undefined ? {} : { jump }),
      nonce: ++nonceRef.current,
    })
  }

  /** 发送给云端的面板对话上下文：当前节 + 播放位置 + 最近一次「选中即问」的原文。 */
  const buildChatContext = useCallback((): StudentQaContext | null => {
    const current = sectionRef.current
    if (current === null) return null
    const position = getStoredPosition(current.courseId, current.id) ?? 0
    return buildQaContext(current, position, askSelectionRef.current)
  }, [])

  const handleQuestionSent = useCallback((): void => {
    askSelectionRef.current = null
  }, [])

  const askAboutSection = (): void => {
    const current = sectionRef.current
    if (current === null) return
    const position = getStoredPosition(current.courseId, current.id) ?? 0
    postStudyContext(buildQaContext(current, position, null))
    askSelectionRef.current = null
    setPrefill(buildAskPrompt(t, null))
    revealChat()
  }

  /** 选中即问：选中文本写进对话栏输入框并带上上下文，发送前不消耗额度。 */
  const askWithSelection = (): void => {
    const current = sectionRef.current
    const text = selectionRef.current
    if (current === null || text === null) return
    const position = getStoredPosition(current.courseId, current.id) ?? 0
    postStudyContext(buildQaContext(current, position, text))
    askSelectionRef.current = text
    setPrefill(buildAskPrompt(t, text))
    revealChat()
    selectionRef.current = null
    setSelection(null)
    window.getSelection()?.removeAllRanges()
  }

  const sectionAst = useMemo(() => {
    const body = section?.body ?? ''
    if (body.trim() === '') return null
    try {
      return parseDsl(body, section?.dslVersion ?? undefined)
    } catch {
      return null
    }
  }, [section])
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
  const statsTotal = usingOutline ? flat.length : (activeSummary?.sectionCount ?? 0)
  const statsDone = usingOutline
    ? flat.filter((item) => item.section.completed).length
    : (activeSummary?.completedSectionCount ?? 0)
  const statsPct = usingOutline
    ? flat.length === 0
      ? 0
      : Math.round((statsDone / flat.length) * 100)
    : (activeSummary?.progress ?? 0)

  const currentFlat = section === null ? undefined : flat.find((item) => item.section.id === section.id)
  /**
   * 节头进度摘要：完成态 / 播放位置百分比、已看片段数（本机内存表）与随堂测验数。
   * 不做记忆：播放位置与已看片段都在模块级内存表里，随进度事件的重渲染现算才准。
   */
  const sectionMeta: string[] = []
  if (section !== null) {
    const position = getStoredPosition(section.courseId, section.id) ?? 0
    const maxToMs = Math.max(0, ...section.clips.map((clip) => clip.toMs))
    const watchPct = maxToMs > 0 ? Math.min(100, Math.round((position / maxToMs) * 100)) : position > 0 ? 100 : 0
    sectionMeta.push(
      currentFlat?.section.completed === true
        ? t('course.statusDone')
        : t('course.headPct', { progress: watchPct }),
    )
    if (section.clips.length > 0) {
      sectionMeta.push(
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
    if (lessonWidgets.quizzes.length > 0) {
      sectionMeta.push(t('course.quizCount', { count: lessonWidgets.quizzes.length }))
    }
  }
  const courseTitle =
    activeCourseId === null
      ? ''
      : activeSummary?.title ?? (usingOutline && outline !== null ? outline.title : '')
  const chapterTitle =
    currentFlat?.chapterTitle ?? (section === null ? '' : section.courseTitle)
  const currentSectionId = section?.id ?? target?.sectionId
  const sectionTitle = section?.title ?? ''

  const neighbors = outline !== null && section !== null ? sectionNeighbors(outline, section.id) : undefined
  const prevItem = neighbors?.prev
  const nextItem = neighbors?.next
  const hasBody = section !== null && section.body !== null && section.body.trim() !== ''
  /** 页版节（arch/06 §14）：body 为空，整页由服务端装配，宿主 iframe 零信任承载。 */
  const deckDoc = section?.format === 'deck' ? (section.deck?.doc ?? null) : null

  const chatCollapsed = panel.layout.chatCollapsed
  const desktop = panel.desktop
  const chatShown = desktop ? !chatCollapsed : chatOpen
  const tocCollapsed = panel.layout.tocCollapsed
  const tocDesktop = panel.tocDesktop
  const tocShown = hasToc && (tocDesktop ? !tocCollapsed : tocDrawerOpen)

  const reader = (
    <>
      {actionError !== null ? (
        <ErrorPanel title={t('error.actionFailed')} message={errorText(actionError, t)} />
      ) : null}

      {section !== null ? (
        <header className="tc-readerHeader">
          <p className="tc-readerEyebrow">{chapterTitle}</p>
          <h1 className="tc-courseTitle">
            {currentFlat === undefined ? section.title : `${currentFlat.number} ${section.title}`}
          </h1>
          <div className="tc-courseMetaChips">
            {sectionMeta.length > 1 ? (
              <span className={`tc-chip${currentFlat?.section.completed === true ? ' tc-chipDone' : ''}`}>
                {sectionMeta.join(' · ')}
              </span>
            ) : null}
            <span className="tc-chip tc-chipQuiet">{t('course.metaFree')}</span>
            <button
              type="button"
              className="tc-chip tc-chipAsk"
              title={t('course.askTitle')}
              onClick={askAboutSection}
            >
              <SparkIcon size={12} />
              {t('course.askSection')}
            </button>
          </div>
        </header>
      ) : outlineError === null || outlineError === undefined ? (
        courseTitle !== '' ? (
          <header className="tc-readerHeader">
            <p className="tc-readerEyebrow">{t('course.toc')}</p>
            <h1 className="tc-courseTitle">{courseTitle}</h1>
          </header>
        ) : null
      ) : null}

      {section !== null ? (
        <>
          {playback.status !== 'idle' ? (
            <div className="tc-citationBanner" role="status">
              <SparkIcon size={14} />
              <span>{playback.label}</span>
            </div>
          ) : null}
          {playback.status === 'loading' ? (
            <LoadingLine small label={t('player.loading')} />
          ) : null}
          {playback.status === 'error' ? (
            <ErrorPanel
              title={t('player.loadFailed')}
              message={errorText(playback.error, t)}
              actionLabel={t('action.retry')}
              onAction={() =>
                void runPlayback(section, playback.request, playback.label, playback.autoplay)
              }
            />
          ) : null}
          {playback.status === 'ready' ? (
            <ClipPlayer
              key={`${playback.seq}:${playback.data.url}|${playback.data.fromMs}|${playback.data.toMs}`}
              t={t}
              playback={playback.data}
              autoplay={playback.autoplay}
              onProgress={(ms) => handleClipProgress(section, ms, playback.request.segmentId)}
            />
          ) : null}

          {section.clips.length > 0 ? (
            <div className="tc-segs" role="group" aria-label={t('section.clips')}>
              {section.clips.map((clip) => {
                const active = clip.segmentId === activeSegmentId
                return (
                  <button
                    key={clip.segmentId}
                    type="button"
                    className={`tc-seg${active ? ' tc-segOn' : ''}`}
                    disabled={!clip.playable}
                    title={`${formatClock(clip.fromMs)} – ${formatClock(clip.toMs)}`}
                    onClick={() =>
                      void runPlayback(
                        section,
                        { courseId: section.courseId, segmentId: clip.segmentId },
                        clip.label,
                        true,
                      )
                    }
                  >
                    <span className="tc-segTime">{formatClock(clip.fromMs)}</span>
                    <span className="tc-segLabel">{clip.label}</span>
                  </button>
                )
              })}
            </div>
          ) : null}

          {deckDoc !== null ? (
            <DeckFrame doc={deckDoc} title={section.title} className="tc-deck" />
          ) : hasBody ? (
            <DslBody
              t={t}
              body={section.body!}
              version={section.dslVersion}
              figures={section.figures}
              widgets={section.widgets}
              clips={section.clips}
              activeSegmentId={activeSegmentId}
              onPlayClip={(clip) =>
                void runPlayback(
                  section,
                  { courseId: section.courseId, segmentId: clip.segmentId },
                  clip.label,
                  true,
                )
              }
            />
          ) : (
            <div className="tc-empty">{t('section.emptyBody')}</div>
          )}

          {lessonWidgets.interactive.length > 0 ? (
            <section className="tc-widgets" id={WIDGETS_ANCHOR_ID}>
              <h3>{t('section.widgets', { count: lessonWidgets.interactive.length })}</h3>
              <p className="tc-infoNote">
                <InfoIcon size={13} />
                <span>{t('course.localOnly')}</span>
              </p>
              {lessonWidgets.interactive.map((widget) => (
                <WidgetHost key={widget.id} widget={widget} figures={widgetFigures} />
              ))}
            </section>
          ) : null}

          {lessonWidgets.quizzes.length > 0 ? (
            <section className="tc-widgets tc-quiz" id={QUIZ_ANCHOR_ID}>
              <h3>{t('course.quizzes', { count: lessonWidgets.quizzes.length })}</h3>
              <p className="tc-infoNote">
                <InfoIcon size={13} />
                <span>{t('course.localOnly')}</span>
              </p>
              {lessonWidgets.quizzes.map((widget, index) => (
                <WidgetHost
                  key={widget.id}
                  widget={widget}
                  figures={widgetFigures}
                  quizNo={index + 1}
                />
              ))}
            </section>
          ) : null}

          {prevItem !== undefined || nextItem !== undefined ? (
            <nav className="tc-lessonNav" aria-label={t('course.navTitle')}>
              {prevItem !== undefined ? (
                <button
                  type="button"
                  className="tc-lessonNavBtn"
                  onClick={() => openSection(prevItem.courseId, prevItem.section.id)}
                >
                  <ChevronLeftIcon size={14} />
                  <span>
                    <small>{t('course.prev')}</small>
                    <b>
                      {prevItem.number} {prevItem.section.title}
                    </b>
                  </span>
                </button>
              ) : (
                <span className="tc-lessonNavSpacer" />
              )}
              {nextItem !== undefined ? (
                <button
                  type="button"
                  className="tc-lessonNavBtn tc-lessonNavNext"
                  onClick={() => openSection(nextItem.courseId, nextItem.section.id)}
                >
                  <span>
                    <small>{t('course.next')}</small>
                    <b>
                      {nextItem.number} {nextItem.section.title}
                    </b>
                  </span>
                  <ChevronRightIcon size={14} />
                </button>
              ) : (
                <span className="tc-lessonNavSpacer" />
              )}
            </nav>
          ) : null}
        </>
      ) : sectionLoading ? (
        <LoadingLine label={t('section.loading')} />
      ) : sectionError !== null && sectionError !== undefined ? (
        <ErrorPanel
          title={t('error.list')}
          message={errorText(sectionError, t)}
          actionLabel={t('action.retry')}
          onAction={() => setSectionReload((value) => value + 1)}
        />
      ) : outlineLoading ? (
        <LoadingLine label={t('course.loading')} />
      ) : outlineError !== null && outlineError !== undefined ? (
        <ErrorPanel
          title={t('error.list')}
          message={errorText(outlineError, t)}
          actionLabel={t('action.retry')}
          onAction={() => setOutlineReload((value) => value + 1)}
        />
      ) : (
        <div className="tc-empty">
          {usingOutline && outline !== null && outline.chapters.length === 0
            ? t('courses.noChapters')
            : t('course.pickSection')}
        </div>
      )}
    </>
  )

  return (
    <div className="tc-root tc-course" ref={rootRef} data-wb-theme={hostTheme}>
      <style>{COACH_CSS}</style>

      {status === null ? (
        <div className="tc-courseBoot">
          {statusError === null ? (
            <div className="tc-center" role="status">
              <span className="tc-spinner" aria-hidden="true" />
              <p>{t('boot.loading')}</p>
            </div>
          ) : (
            <ErrorPanel
              title={t('boot.error')}
              message={errorText(statusError, t)}
              actionLabel={t('action.retry')}
              onAction={handleRefresh}
            />
          )}
        </div>
      ) : !signedIn ? (
        phase === 'login' ? (
          <LoginView
            t={t}
            status={status}
            appearance={appearance}
            notice={authNotice}
            onSignedIn={handleSignedIn}
            onReload={handleRefresh}
          />
        ) : (
          <WelcomeView t={t} appearance={appearance} onStart={() => setPhase('login')} />
        )
      ) : locked ? (
        <LockedView
          t={t}
          appearance={appearance}
          username={account?.username ?? ''}
          checking={loading}
          loggingOut={loggingOut}
          onRecheck={handleRecheck}
          onLogout={() => void handleLogout()}
        />
      ) : (
        <>
          <header className="tc-courseBar">
            <div className="tc-courseBarBrand">
              <BrandMark size={26} />
              {inCourse ? null : <span className="tc-courseBarTitle">{t('app.title')}</span>}
            </div>
            {inCourse ? (
              <nav className="tc-courseCrumbs" aria-label={t('layout.crumbs')}>
                <button type="button" className="tc-crumbLink" onClick={backToList}>
                  {t('course.listTitle')}
                </button>
                <span className="tc-crumbSep" aria-hidden="true">
                  /
                </span>
                <button
                  type="button"
                  className="tc-crumbLink tc-crumbCourse"
                  title={t('course.backToToc')}
                  onClick={scrollToToc}
                >
                  {courseTitle}
                </button>
                {sectionTitle !== '' ? (
                  <>
                    <span className="tc-crumbSep" aria-hidden="true">
                      /
                    </span>
                    <b>{sectionTitle}</b>
                  </>
                ) : null}
              </nav>
            ) : (
              <nav className="tc-courseCrumbs" aria-label={t('layout.crumbs')}>
                <b>{t('course.listTitle')}</b>
              </nav>
            )}
            <div className="tc-courseChips">
              {inCourse && statsTotal > 0 ? (
                <>
                  <span className="tc-chip tc-chipMono">
                    {t('course.headProgress', { completed: statsDone, total: statsTotal })}
                  </span>
                  <span className="tc-chip">{t('course.headPct', { progress: statsPct })}</span>
                </>
              ) : null}
            </div>
            <div className="tc-headActions">
              <button
                type="button"
                className="tc-iconBtn"
                title={t('action.refresh')}
                aria-label={t('action.refresh')}
                disabled={loading}
                onClick={handleRefresh}
              >
                <span className={loading ? 'tc-spin' : undefined}>
                  <RefreshIcon size={16} />
                </span>
              </button>
              {appearance !== null ? (
                <AppearanceButton t={t} appearance={appearance} />
              ) : null}
              {hasToc ? (
                <button
                  type="button"
                  className={`tc-btn tc-btnQuiet tc-btnSmall tc-tocToggle${tocShown ? ' tc-tocToggleOn' : ''}`}
                  aria-expanded={tocShown}
                  aria-controls={COURSE_TOC_ID}
                  title={tocShown ? t('layout.collapseToc') : t('layout.expandToc')}
                  onClick={toggleTocPanel}
                >
                  <PanelLeftIcon size={15} />
                  <span className="tc-tocToggleLabel">{t('course.toc')}</span>
                </button>
              ) : null}
              {inCourse ? (
                <button
                  type="button"
                  className={`tc-btn tc-btnQuiet tc-btnSmall tc-chatToggle${chatShown ? ' tc-chatToggleOn' : ''}`}
                  aria-expanded={chatShown}
                  aria-controls={CHAT_PANEL_ID}
                  title={
                    desktop
                      ? chatCollapsed
                        ? t('layout.expandChat')
                        : t('layout.collapseChat')
                      : t('chat.title')
                  }
                  onClick={toggleChatPanel}
                >
                  <PanelRightIcon size={15} />
                  <span className="tc-chatToggleLabel">{t('chat.toggle')}</span>
                </button>
              ) : null}
              {account !== null ? (
                <AccountMenu t={t} user={account} loggingOut={loggingOut} onLogout={() => void handleLogout()} />
              ) : (
                <button
                  type="button"
                  className="tc-iconBtn"
                  title={t('action.logout')}
                  aria-label={t('action.logout')}
                  disabled={loggingOut}
                  onClick={() => void handleLogout()}
                >
                  <LogoutIcon size={16} />
                </button>
              )}
            </div>
          </header>

          {inCourse ? (
            <div
              ref={bodyRef}
              className={`tc-courseBody${tocDrawerOpen ? ' tc-tocOpen' : ''}${chatOpen ? ' tc-chatOpen' : ''}${panel.resizing ? ' tc-resizing' : ''}`}
              style={
                {
                  gridTemplateColumns: panel.gridTemplate(true, hasToc),
                  [CHAT_WIDTH_VAR]: `${panel.layout.chatWidth}px`,
                } as React.CSSProperties
              }
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  setTocDrawerOpen(false)
                  setChatOpen(false)
                }
              }}
            >
              <MenuRail t={t} onHome={backToList} />
              {hasToc && outline !== null ? (
                <CourseToc
                  t={t}
                  outline={outline}
                  open={tocShown}
                  collapsed={tocDesktop && tocCollapsed}
                  currentSectionId={currentSectionId}
                  onToggle={toggleTocPanel}
                  onSelect={openSection}
                />
              ) : null}
              <section className="tc-courseRead" ref={readRef} aria-label={t('course.title')}>
                <div className="tc-courseReadInner">{reader}</div>
              </section>
              <ChatPanel
                t={t}
                courseId={activeCourseId}
                sectionTitle={section?.title ?? null}
                buildContext={buildChatContext}
                onQuestionSent={handleQuestionSent}
                onAuthFailure={handleAuthFailure}
                onRequestClose={() => setChatOpen(false)}
                collapsed={desktop && chatCollapsed}
              />
              {desktop ? (
                chatCollapsed ? (
                  <button
                    type="button"
                    className="tc-iconBtn tc-reopen tc-reopenChat"
                    title={t('layout.expandChat')}
                    aria-label={t('layout.expandChat')}
                    aria-expanded="false"
                    aria-controls={CHAT_PANEL_ID}
                    onClick={panel.toggleChat}
                  >
                    <PanelRightIcon size={14} />
                  </button>
                ) : (
                  <div
                    className="tc-resizer tc-resizerChat"
                    role="separator"
                    data-tc-resizer=""
                    aria-orientation="vertical"
                    aria-label={t('layout.resizeChat')}
                    aria-valuemin={CHAT_MIN_WIDTH}
                    aria-valuemax={CHAT_MAX_WIDTH}
                    aria-valuenow={panel.layout.chatWidth}
                    aria-controls={CHAT_PANEL_ID}
                    tabIndex={0}
                    onPointerDown={panel.startChatDrag}
                    onPointerMove={panel.dragMove}
                    onPointerUp={panel.dragEnd}
                    onPointerCancel={panel.dragEnd}
                    onKeyDown={onResizerKeyDown}
                  />
                )
              ) : null}
              {selection !== null ? (
                <button
                  type="button"
                  className="tc-selectAsk"
                  style={{ top: selection.top, left: selection.left }}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={askWithSelection}
                >
                  <SparkIcon size={13} />
                  {t('course.selectionAsk')}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="tc-courseBody" style={{ gridTemplateColumns: panel.gridTemplate(false) }}>
              <MenuRail t={t} onHome={() => undefined} />
              <section className="tc-courseList" aria-label={t('course.listTitle')}>
                <CourseListView
                  t={t}
                  courses={courses}
                  loading={loading}
                  error={coursesError}
                  onOpen={openCourse}
                  onRetry={handleRefresh}
                />
              </section>
            </div>
          )}
          <Footer t={t} />
        </>
      )}
    </div>
  )
}
