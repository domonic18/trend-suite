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
import type { CoachStatus } from '../shared/model.js'
import { apiRequest } from './api.js'
import { buildAskPrompt } from './ask-prompt.js'
import { AppearanceButton } from './BrandBar.js'
import { AuthView } from './AuthView.js'
import { ClipPlayer } from './ClipPlayer.js'
import {
  bodyHeadings,
  flatSections,
  sectionNeighbors,
  splitLessonWidgets,
} from './course.js'
import {
  bumpAuthEpoch,
  clearLastLocation,
  clearStoredPositions,
  consumeOpenRequest,
  countWatched,
  getLastLocation,
  getStoredPosition,
  markWatched,
  postStudyContext,
  rememberLocation,
  setStoredPosition,
  useCourseStore,
} from './courseStore.js'
import type { CourseJump } from './courseStore.js'
import { DslBody } from './DslBody.js'
import { errorText, isAuthError } from './errors.js'
import type { Translate } from './errors.js'
import { formatClock } from './format.js'
import { HistoryList } from './HistoryList.js'
import type { HistorySessionListLike } from './history.js'
import {
  BookIcon,
  BrandMark,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  InfoIcon,
  LogoutIcon,
  RefreshIcon,
  SparkIcon,
} from './icons.js'
import { COACH_CSS } from './styles.js'
import type { BrandThemeController } from './theme.js'
import { ErrorPanel, Footer, LoadingLine, useHostTheme } from './ui.js'
import { widgetFiguresOf } from './widgets.js'

const WIDGETS_ANCHOR_ID = 'tc-widgets'
const QUIZ_ANCHOR_ID = 'tc-quiz'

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
  /** 把问题带到 DSH 会话（写入草稿并切过去）；失败返回 false。 */
  ask: (prompt: string) => boolean
  /** 打开本机历史会话并切到对话面（宿主 uiWorkspace.openSession）。 */
  openSession: (sessionId: string) => void
  /** 外观三态（明亮 / 暗黑 / 跟随系统）；宿主主题服务缺席时为 null。 */
  appearance: BrandThemeController | null
  /** 宿主全局标准 prop：会话列表快照选择器（历史提问的数据源）。 */
  useSessions: <Selected>(
    selector: (state: HistorySessionListLike) => Selected,
    equal?: (left: Selected, right: Selected) => boolean,
  ) => Selected
}

/**
 * 课程学习主面板（`main` key=course 全局面板）：左目录树 / 中阅读区 / 右本节栏。
 * 与 DSH 会话共享本机学习上下文：课程/节/位置/选中文本经 StudyStore 写入，
 * 引用回跳经 courseStore 的 openRequest 驱动定位与 fromMs 播放。
 */
export function CoursePanel({
  t,
  ask,
  openSession,
  appearance,
  useSessions,
}: CoursePanelProps): React.ReactElement {
  const { openRequest, authEpoch } = useCourseStore()
  const hostTheme = useHostTheme()

  const [reloadToken, setReloadToken] = useState(0)
  const [status, setStatus] = useState<CoachStatus | null>(null)
  const [statusError, setStatusError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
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
  const [activeAnchor, setActiveAnchor] = useState<string | null>(null)
  const [selection, setSelection] = useState<SelectionBubble | null>(null)
  const [treeOpen, setTreeOpen] = useState(false)
  const [askNotice, setAskNotice] = useState<string | null>(null)
  const [, setPositionTick] = useState(0)
  const [, setWatchedTick] = useState(0)

  const readRef = useRef<HTMLDivElement | null>(null)
  const sectionRef = useRef<StudentSection | null>(null)
  sectionRef.current = section
  const selectionRef = useRef<string | null>(null)
  const selectionTimer = useRef<number | undefined>(undefined)
  const askNoticeTimer = useRef<number | undefined>(undefined)
  const playbackToken = useRef(0)
  const nonceRef = useRef(0)
  const resolvingNonceRef = useRef<number | null>(null)

  const postCurrentContext = useCallback((selected: string | null): void => {
    const current = sectionRef.current
    if (current === null) return
    const position = getStoredPosition(current.courseId, current.id) ?? 0
    postStudyContext(buildQaContext(current, position, selected))
  }, [])

  const leaveSignedInState = useCallback((notice: unknown): void => {
    setAuthNotice(notice)
    setStatus((previous) => (previous === null ? null : { ...previous, signedIn: false }))
    setCourses(null)
    setCoursesError(null)
    setActiveCourseId(null)
    setOutline(null)
    setOutlineError(null)
    setOutlineLoading(false)
    setTarget(null)
    setSection(null)
    setSectionError(null)
    setSectionLoading(false)
    setPlayback({ status: 'idle' })
    setActiveSegmentId(undefined)
    setActiveAnchor(null)
    setSelection(null)
    selectionRef.current = null
    setTreeOpen(false)
    setActionError(null)
    postStudyContext(null)
    clearLastLocation()
    clearStoredPositions()
  }, [])

  const handleAuthFailure = useCallback(
    (error: unknown): boolean => {
      if (!isAuthError(error)) return false
      leaveSignedInState(error)
      return true
    },
    [leaveSignedInState],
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

  // 1) 登录态与课程列表；显式登录/登出通过 authEpoch 通知右栏同步重读。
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

  // 2) 引用芯片/最近知识点发来的打开请求（切面板由调用方完成）。
  useEffect(() => {
    if (openRequest === null) return
    consumeOpenRequest(openRequest.seq)
    setTreeOpen(false)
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

  // 3) 课程列表就绪后：恢复上次学习位置，否则进第一门课。
  useEffect(() => {
    if (courses === null || courses.length === 0) return
    if (target !== null || activeCourseId !== null) return
    const last = getLastLocation()
    if (last !== null && courses.some((course) => course.id === last.courseId)) {
      setActiveCourseId(last.courseId)
      setTarget({
        courseId: last.courseId,
        sectionId: last.sectionId,
        nonce: ++nonceRef.current,
      })
      return
    }
    setActiveCourseId(courses[0]!.id)
  }, [courses, target, activeCourseId])

  // 4) 目录：按当前课程读大纲，并把云端保存的学习位置灌入本机位置表。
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

  // 5) 大纲加载后若还没有当前节（首次进入/切课）：自动选第一节未学完的节。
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

  // 6) 打开目标只带了 sectionId 时（最近知识点可能没有 courseId）：逐门课找所属课程。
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

  // 7) 读当前节：重置片段/选中/锚点，写入学习位置与全局上下文。
  useEffect(() => {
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
    setActiveAnchor(null)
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

  // 8) 节就绪后：引用回跳自动播引用片段；普通进入只定位到含上次位置的片段（不自动播放）。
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

  // 9) 选中即问：阅读区内的选区浮出按钮，并把选中文本（≤2000 字，仅本机）写入上下文。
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
      if (askNoticeTimer.current !== undefined) window.clearTimeout(askNoticeTimer.current)
      if (selectionTimer.current !== undefined) window.clearTimeout(selectionTimer.current)
    },
    [],
  )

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

  const selectCourse = (courseId: string): void => {
    setTreeOpen(false)
    if (courseId === activeCourseId) return
    setActiveCourseId(courseId)
    setTarget(null)
    setSection(null)
    setSectionError(null)
    setPlayback({ status: 'idle' })
    setActiveSegmentId(undefined)
    setActiveAnchor(null)
  }

  const openSection = (courseId: string, sectionId: string, jump?: CourseJump): void => {
    if (courseId !== activeCourseId) setActiveCourseId(courseId)
    setTreeOpen(false)
    setTarget({
      courseId,
      sectionId,
      ...(jump === undefined ? {} : { jump }),
      nonce: ++nonceRef.current,
    })
  }

  const notifyAskFailed = (): void => {
    setAskNotice(t('course.askFailed'))
    if (askNoticeTimer.current !== undefined) window.clearTimeout(askNoticeTimer.current)
    askNoticeTimer.current = window.setTimeout(() => setAskNotice(null), 5000)
  }

  const askAboutSection = (): void => {
    const current = sectionRef.current
    if (current === null) return
    const text = selectionRef.current
    const position = getStoredPosition(current.courseId, current.id) ?? 0
    postStudyContext(buildQaContext(current, position, text))
    if (!ask(buildAskPrompt(t, text))) notifyAskFailed()
    selectionRef.current = null
    setSelection(null)
  }

  const askWithSelection = (): void => {
    const current = sectionRef.current
    const text = selectionRef.current
    if (current === null || text === null) return
    const position = getStoredPosition(current.courseId, current.id) ?? 0
    postStudyContext(buildQaContext(current, position, text))
    if (!ask(buildAskPrompt(t, text))) notifyAskFailed()
    selectionRef.current = null
    setSelection(null)
    window.getSelection()?.removeAllRanges()
  }

  const scrollToAnchor = (id: string): void => {
    setActiveAnchor(id)
    const element = document.getElementById(id)
    const read = readRef.current
    if (element === null || read === null || !read.contains(element)) return
    element.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const headings = useMemo(
    () => bodyHeadings(section?.body ?? '', section?.dslVersion ?? null),
    [section],
  )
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

  const signedIn = status?.signedIn === true
  const flat = useMemo(() => (outline === null ? [] : flatSections(outline)), [outline])
  const usingOutline = outline !== null && outline.id === activeCourseId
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
  const courseTitle =
    activeCourseId === null
      ? ''
      : activeSummary?.title ?? (usingOutline && outline !== null ? outline.title : '')
  const chapterTitle =
    currentFlat?.chapterTitle ?? (section === null ? '' : section.courseTitle)
  const currentSectionId = section?.id ?? target?.sectionId

  const currentPosition = section === null ? 0 : (getStoredPosition(section.courseId, section.id) ?? 0)
  const maxToMs =
    section === null ? 0 : Math.max(0, ...section.clips.map((clip) => clip.toMs))
  const watchPct =
    maxToMs > 0
      ? Math.min(100, Math.round((currentPosition / maxToMs) * 100))
      : currentPosition > 0
        ? 100
        : 0
  const watchedCount =
    section === null
      ? 0
      : countWatched(
          section.courseId,
          section.id,
          section.clips.map((clip) => clip.segmentId),
        )
  const completedNow = currentFlat?.section.completed === true
  const neighbors = outline !== null && section !== null ? sectionNeighbors(outline, section.id) : undefined
  const prevItem = neighbors?.prev
  const nextItem = neighbors?.next
  const hasBody = section !== null && section.body !== null && section.body.trim() !== ''

  return (
    <div className="tc-root tc-course" data-wb-theme={hostTheme}>
      <style>{COACH_CSS}</style>
      <header className="tc-courseBar">
        <div className="tc-courseBarBrand">
          <BrandMark size={26} />
          <h1 className="tc-courseBarTitle">{t('course.title')}</h1>
        </div>
        {signedIn && courseTitle !== '' ? (
          <div className="tc-courseCrumbs">
            <span>{t('course.treeRoot')}</span>
            <span className="tc-crumbSep">/</span>
            <span className="tc-crumbCourse">{courseTitle}</span>
            {chapterTitle !== '' ? (
              <>
                <span className="tc-crumbSep">/</span>
                <b>{chapterTitle}</b>
              </>
            ) : null}
          </div>
        ) : null}
        <div className="tc-courseChips">
          {signedIn && statsTotal > 0 ? (
            <>
              <span className="tc-chip tc-chipMono">
                {t('course.headProgress', { completed: statsDone, total: statsTotal })}
              </span>
              <span className="tc-chip">{t('course.headPct', { progress: statsPct })}</span>
            </>
          ) : null}
        </div>
        <div className="tc-headActions">
          {signedIn ? (
            <>
              <button
                type="button"
                className="tc-btn tc-btnQuiet tc-btnSmall tc-outlineToggle"
                aria-expanded={treeOpen}
                onClick={() => setTreeOpen((value) => !value)}
              >
                <BookIcon size={14} />
                {t('course.outlineToggle')}
              </button>
              {section !== null ? (
                <button
                  type="button"
                  className="tc-btn tc-btnPrimary tc-btnSmall tc-headAsk"
                  title={t('course.askSection')}
                  onClick={askAboutSection}
                >
                  <SparkIcon size={14} />
                  <span className="tc-headAskLabel">{t('course.ask')}</span>
                </button>
              ) : null}
            </>
          ) : null}
          {appearance !== null ? (
            <AppearanceButton t={t} appearance={appearance} className="tc-appearance tc-headAppearance" />
          ) : null}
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
          {signedIn ? (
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
          ) : null}
        </div>
      </header>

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
        <div className="tc-authArea">
          <AuthView
            status={status}
            t={t}
            onSignedIn={handleSignedIn}
            onReload={handleRefresh}
            notice={authNotice}
          />
        </div>
      ) : (
        <div className="tc-courseBody">
          <aside
            className={`tc-courseTree${treeOpen ? ' tc-open' : ''}`}
            aria-label={t('course.treeTitle')}
          >
            <div className="tc-treeHead">
              <span>{t('course.treeTitle')}</span>
              {usingOutline ? <span className="tc-treePct">{statsPct}%</span> : null}
            </div>
            {usingOutline ? (
              <div className="tc-progressTrack">
                <div
                  className="tc-progressFill"
                  style={{ inlineSize: `${Math.min(Math.max(statsPct, 0), 100)}%` }}
                />
              </div>
            ) : null}
            <div className="tc-treeScroll">
              <div className="tc-treeRoot">{t('course.treeRoot')}</div>
              {courses === null ? (
                coursesError !== null && coursesError !== undefined ? (
                  <ErrorPanel
                    title={t('error.list')}
                    message={errorText(coursesError, t)}
                    actionLabel={t('action.retry')}
                    onAction={handleRefresh}
                  />
                ) : (
                  <LoadingLine small label={t('courses.loading')} />
                )
              ) : courses.length === 0 ? (
                <p className="tc-treeNote">{t('courses.empty')}</p>
              ) : (
                courses.map((course) => {
                  const active = course.id === activeCourseId
                  const done = active && usingOutline ? statsDone : course.completedSectionCount
                  const total = active && usingOutline ? statsTotal : course.sectionCount
                  const pct = active && usingOutline ? statsPct : course.progress
                  return (
                    <div className="tc-treeCourseWrap" key={course.id}>
                      <button
                        type="button"
                        className={`tc-treeCourse${active ? ' tc-treeCourseOn' : ''}`}
                        aria-expanded={active}
                        onClick={() => selectCourse(course.id)}
                      >
                        <ChevronRightIcon size={12} className="tc-treeChevron" />
                        <span className="tc-treeCourseTitle">{course.title}</span>
                        <span
                          className="tc-treeCoursePct"
                          title={t('courses.progress', { completed: done, total })}
                        >
                          {pct}%
                        </span>
                      </button>
                      {active ? (
                        outline === null ? (
                          outlineError !== null && outlineError !== undefined ? (
                            <div className="tc-treeNote tc-error">
                              {errorText(outlineError, t)}
                              <button
                                type="button"
                                className="tc-btn tc-btnQuiet tc-btnSmall"
                                onClick={() => setOutlineReload((value) => value + 1)}
                              >
                                {t('action.retry')}
                              </button>
                            </div>
                          ) : outlineLoading ? (
                            <LoadingLine small label={t('course.loading')} />
                          ) : null
                        ) : outline.chapters.length === 0 ? (
                          <p className="tc-treeNote">{t('courses.noChapters')}</p>
                        ) : (
                          outline.chapters.map((chapter) => (
                            <div className="tc-treeChapter" key={chapter.id}>
                              <div className="tc-treeChapterTitle">{chapter.title}</div>
                              {chapter.sections.map((item) => {
                                const current = currentSectionId === item.id
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    className={`tc-treeSection${current ? ' tc-treeSectionOn' : ''}`}
                                    aria-current={current ? 'true' : undefined}
                                    onClick={() => openSection(outline.id, item.id)}
                                  >
                                    <span
                                      className={`tc-treeState${item.completed ? ' tc-treeStateDone' : ''}`}
                                    >
                                      {item.completed ? (
                                        <CheckIcon size={12} />
                                      ) : (
                                        `${chapter.order}.${item.order}`
                                      )}
                                    </span>
                                    <span className="tc-treeSectionTitle">{item.title}</span>
                                    {item.positionMs > 0 && !item.completed ? (
                                      <span className="tc-treeTime">
                                        {formatClock(item.positionMs)}
                                      </span>
                                    ) : null}
                                  </button>
                                )
                              })}
                            </div>
                          ))
                        )
                      ) : null}
                    </div>
                  )
                })
              )}
            </div>
            <HistoryList t={t} openSession={openSession} useSessions={useSessions} />
          </aside>

          <section className="tc-courseRead" ref={readRef} aria-label={t('course.title')}>
            <div className="tc-courseReadInner">
              {actionError !== null ? (
                <ErrorPanel
                  title={t('error.actionFailed')}
                  message={errorText(actionError, t)}
                />
              ) : null}
              {courses === null ? (
                loading ? (
                  <LoadingLine label={t('courses.loading')} />
                ) : coursesError !== null && coursesError !== undefined ? (
                  <ErrorPanel
                    title={t('error.list')}
                    message={errorText(coursesError, t)}
                    actionLabel={t('action.retry')}
                    onAction={handleRefresh}
                  />
                ) : null
              ) : courses.length === 0 ? (
                <div className="tc-center">
                  <BookIcon size={28} />
                  <h2>{t('courses.empty')}</h2>
                  <p>{t('courses.emptyHint')}</p>
                </div>
              ) : section !== null ? (
                <>
                  <header className="tc-readerHeader">
                    <p className="tc-readerEyebrow">{chapterTitle}</p>
                    <h1 className="tc-courseTitle">
                      {currentFlat === undefined
                        ? section.title
                        : `${currentFlat.number} ${section.title}`}
                    </h1>
                    <div className="tc-courseMetaChips">
                      {section.clips.length > 0 ? (
                        <span className="tc-chip">
                          {t('course.metaClips', { count: section.clips.length })}
                        </span>
                      ) : null}
                      <span className="tc-chip tc-chipQuiet">{t('course.metaFree')}</span>
                    </div>
                  </header>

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
                      onProgress={(ms) =>
                        handleClipProgress(section, ms, playback.request.segmentId)
                      }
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

                  {hasBody ? (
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
                <div className="tc-empty">{t('course.pickSection')}</div>
              )}
            </div>
          </section>

          <aside className="tc-courseRail" aria-label={t('course.railTitle')}>
            {section !== null ? (
              <>
                <section className="tc-railCard">
                  <h3 className="tc-railTitle">{t('course.anchorTitle')}</h3>
                  <div className="tc-railAnchors">
                    {headings.map((heading) => (
                      <button
                        key={heading.id}
                        type="button"
                        data-level={heading.level}
                        className={`tc-railAnchor${activeAnchor === heading.id ? ' tc-railAnchorOn' : ''}`}
                        onClick={() => scrollToAnchor(heading.id)}
                      >
                        {heading.text}
                      </button>
                    ))}
                    {lessonWidgets.interactive.length > 0 ? (
                      <button
                        type="button"
                        className={`tc-railAnchor${activeAnchor === WIDGETS_ANCHOR_ID ? ' tc-railAnchorOn' : ''}`}
                        onClick={() => scrollToAnchor(WIDGETS_ANCHOR_ID)}
                      >
                        {t('course.widgetsAnchor')}
                      </button>
                    ) : null}
                    {lessonWidgets.quizzes.length > 0 ? (
                      <button
                        type="button"
                        className={`tc-railAnchor${activeAnchor === QUIZ_ANCHOR_ID ? ' tc-railAnchorOn' : ''}`}
                        onClick={() => scrollToAnchor(QUIZ_ANCHOR_ID)}
                      >
                        {t('course.quizzesAnchor')}
                      </button>
                    ) : null}
                    {headings.length === 0 &&
                    lessonWidgets.interactive.length === 0 &&
                    lessonWidgets.quizzes.length === 0 ? (
                      <p className="tc-hint">{t('course.anchorEmpty')}</p>
                    ) : null}
                  </div>
                </section>

                <section className="tc-railCard">
                  <h3 className="tc-railTitle">{t('course.askCardTitle')}</h3>
                  <p className="tc-railBody">{t('course.askCardBody')}</p>
                  <button
                    type="button"
                    className="tc-btn tc-btnPrimary tc-btnSmall"
                    onClick={askAboutSection}
                  >
                    <SparkIcon size={13} />
                    {t('course.askCardButton')}
                  </button>
                  {selection !== null ? (
                    <p className="tc-railNote tc-railQuote">“{selection.text}”</p>
                  ) : null}
                  <p className="tc-railNote">
                    {t('course.askCardCitation', {
                      title: section.title,
                      position: formatClock(currentPosition),
                    })}
                  </p>
                  {askNotice !== null ? (
                    <p className="tc-railNote tc-error" role="alert">
                      {askNotice}
                    </p>
                  ) : null}
                </section>

                <section className="tc-railCard">
                  <h3 className="tc-railTitle">{t('course.progressTitle')}</h3>
                  <div className="tc-railStat">
                    <span>{t('course.progressWatched')}</span>
                    <b>
                      {formatClock(currentPosition)} / {formatClock(maxToMs)}
                    </b>
                  </div>
                  <div
                    className="tc-progressTrack"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={watchPct}
                  >
                    <div
                      className="tc-progressFill"
                      style={{ inlineSize: `${Math.min(Math.max(watchPct, 0), 100)}%` }}
                    />
                  </div>
                  <div className="tc-railStat">
                    <span>{t('course.progressClips')}</span>
                    <b>
                      {t('course.progressClipsValue', {
                        watched: watchedCount,
                        total: section.clips.length,
                      })}
                    </b>
                  </div>
                  <div className="tc-railStat">
                    <span>{t('course.progressQuizzes')}</span>
                    <b>
                      {t('course.progressQuizzesValue', { count: lessonWidgets.quizzes.length })}
                    </b>
                  </div>
                  <div className="tc-railStat">
                    <span>{t('course.progressState')}</span>
                    <b className={completedNow ? 'tc-railDone' : undefined}>
                      {completedNow ? t('course.completed') : t('course.progressLearning')}
                    </b>
                  </div>
                </section>

                <section className="tc-railCard tc-railCardQuiet">
                  <h3 className="tc-railTitle">{t('course.studyTitle')}</h3>
                  <p className="tc-railBody">{t('course.studyBody')}</p>
                </section>
              </>
            ) : (
              <p className="tc-railEmpty tc-hint">{t('course.railEmpty')}</p>
            )}
          </aside>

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
      )}
      <Footer t={t} />
    </div>
  )
}
