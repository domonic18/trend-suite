import { useCallback, useEffect } from 'react'
import type { StudentPlaybackRequest, StudentQaContext, StudentSection } from '@trend-suite/contracts'
import { isAuthError } from '../../lib/errors.js'
import { buildAskPrompt } from '../chat/ask-prompt.js'
import { abortChatStreams, setPrefill } from '../chat/chat-store.js'
import { fetchOutline, fetchSection, postStudyContext, reportProgress, requestPlayback } from './api.js'
import { flatSections } from './course.js'
import {
  consumeOpenRequest,
  getLastLocation,
  getStoredPosition,
  markWatched,
  rememberLocation,
  setStoredPosition,
} from './courseStore.js'
import { useCourseStore } from './useCourseStore.js'
import type { CourseJump } from './courseStore.js'
import { buildQaContext, bubblePosition, seedStoredPositions } from './courseView.js'
import type { PanelContext } from './panelContext.js'

export interface PanelReaderActions {
  /** 回课程列表：清掉当前课与节，并重读课程列表（进度以云端为准）。 */
  backToList: () => void
  /** 从列表进课：本次运行内打开过这门课就回到上次那一节，否则等大纲就绪后选第一节未学完的节。 */
  openCourse: (courseId: string) => void
  openSection: (courseId: string, sectionId: string, jump?: CourseJump) => void
  runPlayback: (
    owner: StudentSection,
    request: StudentPlaybackRequest,
    label: string,
    autoplay: boolean,
  ) => Promise<void>
  handleClipProgress: (owner: StudentSection, positionMs: number, segmentId: string | undefined) => void
  /** 发送给云端的面板对话上下文：当前节 + 播放位置 + 最近一次「选中即问」的原文。 */
  buildChatContext: () => StudentQaContext | null
  onQuestionSent: () => void
  askAboutSection: () => void
  askWithSelection: () => void
}

interface ReaderDeps {
  onAuthFailure: (error: unknown) => boolean
  revealChat: () => void
}

/**
 * 阅读：打开请求 → 课程大纲 → 当前节 → 片段播放与进度上报，外加「选中即问」的选区监听。
 * 请求都带取消标记：换课 / 换节 / 卸载之后迟到的响应不再写状态。
 */
export function usePanelReader(ctx: PanelContext, deps: ReaderDeps): PanelReaderActions {
  const {
    state,
    dispatch,
    t,
    readRef,
    resetSection,
    sectionRef,
    selectionRef,
    askSelectionRef,
    selectionTimer,
    playbackToken,
    nextNonce,
    resolvingNonceRef,
  } = ctx
  const { activeCourseId, outline, target, section, courses, outlineReload, sectionReload } = state
  const { onAuthFailure, revealChat } = deps
  const { openRequest } = useCourseStore()

  // 对话栏引用芯片 / 相邻知识点发来的打开请求（切面板由调用方完成）：直达课程页的某一节。
  useEffect(() => {
    if (openRequest === null) return
    consumeOpenRequest(openRequest.seq)
    dispatch({ type: 'drawer/chat', open: false })
    if (openRequest.sectionId === undefined) {
      if (openRequest.courseId !== undefined) {
        dispatch({ type: 'course/show', courseId: openRequest.courseId, clearTarget: true })
      }
      return
    }
    dispatch({
      type: 'section/open',
      ...(openRequest.courseId === undefined ? {} : { courseId: openRequest.courseId }),
      target: {
        ...(openRequest.courseId === undefined ? {} : { courseId: openRequest.courseId }),
        sectionId: openRequest.sectionId,
        ...(openRequest.jump === undefined ? {} : { jump: openRequest.jump }),
        nonce: nextNonce(),
      },
    })
  }, [openRequest, dispatch])

  // 目录：按当前课程读大纲，并把云端保存的学习位置灌入本机位置表。
  useEffect(() => {
    if (activeCourseId === null) {
      dispatch({ type: 'outline/clear' })
      return
    }
    let cancelled = false
    dispatch({ type: 'outline/load' })
    void (async () => {
      try {
        const course = await fetchOutline(activeCourseId)
        if (cancelled) return
        seedStoredPositions(course)
        dispatch({ type: 'outline/loaded', course })
      } catch (failure) {
        if (cancelled) return
        if (!onAuthFailure(failure)) dispatch({ type: 'outline/failed', error: failure })
      } finally {
        if (!cancelled) dispatch({ type: 'outline/settled' })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [activeCourseId, outlineReload, onAuthFailure, dispatch])

  // 大纲加载后若还没有当前节（从列表进课 / 切课）：自动选第一节未学完的节。
  useEffect(() => {
    if (outline === null || outline.id !== activeCourseId) return
    if (target !== null && (target.courseId === undefined || target.courseId === outline.id)) {
      return
    }
    const flat = flatSections(outline)
    const next = flat.find((item) => !item.section.completed) ?? flat[0]
    if (next === undefined) {
      dispatch({ type: 'target/clear' })
      return
    }
    dispatch({
      type: 'target/set',
      target: { courseId: outline.id, sectionId: next.section.id, nonce: nextNonce() },
    })
  }, [outline, activeCourseId, target, dispatch])

  // 打开目标只带了 sectionId 时（相邻知识点可能没有 courseId）：逐门课找所属课程。
  useEffect(() => {
    if (target === null || target.courseId !== undefined || courses === null) return
    if (outline !== null && flatSections(outline).some((item) => item.section.id === target.sectionId)) {
      dispatch({ type: 'course/show', courseId: outline.id })
      dispatch({ type: 'target/course', nonce: target.nonce, courseId: outline.id })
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
          const found = await fetchOutline(course.id)
          if (cancelled) return
          if (!flatSections(found).some((item) => item.section.id === sectionId)) continue
          dispatch({ type: 'course/show', courseId: found.id })
          dispatch({ type: 'target/course', nonce, courseId: found.id })
          return
        } catch (failure) {
          if (cancelled) return
          if (isAuthError(failure)) {
            onAuthFailure(failure)
            return
          }
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [target, courses, outline, onAuthFailure, dispatch])

  // 读当前节：中止进行中的对话流，重置片段/选中，写入学习位置与全局上下文。
  useEffect(() => {
    abortChatStreams()
    askSelectionRef.current = null
    if (target === null) {
      dispatch({ type: 'reader/clear' })
      return
    }
    let cancelled = false
    playbackToken.current += 1
    dispatch({ type: 'section/load' })
    selectionRef.current = null
    window.getSelection()?.removeAllRanges()
    const nonce = target.nonce
    const requestedCourseId = target.courseId
    void (async () => {
      try {
        const loaded = await fetchSection(target.sectionId, requestedCourseId)
        if (cancelled) return
        dispatch({ type: 'section/loaded', section: loaded })
        rememberLocation({ courseId: loaded.courseId, sectionId: loaded.id })
        dispatch({ type: 'course/show', courseId: loaded.courseId })
        dispatch({ type: 'target/course', nonce, courseId: loaded.courseId })
        postStudyContext(
          buildQaContext(loaded, getStoredPosition(loaded.courseId, loaded.id) ?? 0, null),
        )
        readRef.current?.scrollTo({ top: 0 })
      } catch (failure) {
        if (cancelled) return
        if (!onAuthFailure(failure)) dispatch({ type: 'section/failed', error: failure })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [target?.nonce, sectionReload, onAuthFailure, readRef, dispatch])

  const runPlayback = useCallback(
    async (
      owner: StudentSection,
      request: StudentPlaybackRequest,
      label: string,
      autoplay: boolean,
    ): Promise<void> => {
      const seq = ++playbackToken.current
      dispatch({ type: 'playback/load', seq, label, request, autoplay })
      try {
        const data = await requestPlayback(owner.id, request)
        if (seq !== playbackToken.current) return
        dispatch({ type: 'playback/ready', seq, data })
      } catch (failure) {
        if (seq !== playbackToken.current) return
        if (onAuthFailure(failure)) return
        dispatch({ type: 'playback/failed', seq, error: failure })
      }
    },
    [playbackToken, dispatch, onAuthFailure],
  )

  // 节就绪后：引用回跳自动播引用片段；普通进入只定位到含上次位置的片段（不自动播放）。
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

  // 选中即问：阅读区内的选区浮出按钮，并把选中文本（≤2000 字，仅本机）写入上下文。
  useEffect(() => {
    if (section === null) return
    const postContext = (selected: string | null): void => {
      const current = sectionRef.current
      if (current === null) return
      postStudyContext(
        buildQaContext(current, getStoredPosition(current.courseId, current.id) ?? 0, selected),
      )
    }
    const clearSelection = (): void => {
      if (selectionRef.current === null) return
      selectionRef.current = null
      dispatch({ type: 'selection/clear' })
      if (selectionTimer.current !== undefined) window.clearTimeout(selectionTimer.current)
      selectionTimer.current = window.setTimeout(() => {
        postContext(null)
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
      const { top, left } = bubblePosition(range.getBoundingClientRect(), window.innerWidth)
      selectionRef.current = text
      dispatch({ type: 'selection/set', bubble: { text, top, left } })
      if (selectionTimer.current !== undefined) window.clearTimeout(selectionTimer.current)
      selectionTimer.current = window.setTimeout(() => {
        postContext(selectionRef.current)
      }, 250)
    }
    const onScroll = (): void => {
      if (selectionRef.current === null) return
      const sel = window.getSelection()
      if (sel === null || sel.isCollapsed || sel.rangeCount === 0) {
        clearSelection()
        return
      }
      const { top, left } = bubblePosition(
        sel.getRangeAt(0).getBoundingClientRect(),
        window.innerWidth,
      )
      dispatch({ type: 'selection/move', top, left })
    }
    document.addEventListener('selectionchange', compute)
    const read = readRef.current
    read?.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      document.removeEventListener('selectionchange', compute)
      read?.removeEventListener('scroll', onScroll)
      if (selectionTimer.current !== undefined) window.clearTimeout(selectionTimer.current)
    }
  }, [section?.id, selectionRef, selectionTimer, sectionRef, readRef, dispatch])

  useEffect(
    () => () => {
      playbackToken.current += 1
      abortChatStreams()
      if (selectionTimer.current !== undefined) window.clearTimeout(selectionTimer.current)
    },
    [playbackToken, selectionTimer],
  )

  const handleClipProgress = useCallback(
    (owner: StudentSection, positionMs: number, segmentId: string | undefined): void => {
      setStoredPosition(owner.courseId, owner.id, positionMs)
      dispatch({ type: 'progress/tick' })
      postStudyContext(buildQaContext(owner, positionMs, selectionRef.current))
      if (segmentId !== undefined) {
        const clip = owner.clips.find((item) => item.segmentId === segmentId)
        if (clip !== undefined && positionMs >= clip.toMs - 30) {
          markWatched(owner.courseId, owner.id, segmentId)
          dispatch({ type: 'progress/tick' })
        }
      }
      void reportProgress(owner.courseId, owner.id, positionMs)
        .then((progress) => dispatch({ type: 'progress/applied', progress }))
        .catch((failure: unknown) => {
          onAuthFailure(failure)
        })
    },
    [playbackToken, dispatch, onAuthFailure],
  )

  const backToList = useCallback((): void => {
    resetSection()
    window.getSelection()?.removeAllRanges()
    dispatch({ type: 'course/close' })
  }, [resetSection, dispatch])

  const openCourse = useCallback(
    (courseId: string): void => {
      resetSection()
      const last = getLastLocation()
      dispatch({
        type: 'course/open',
        courseId,
        target:
          last !== null && last.courseId === courseId
            ? { courseId, sectionId: last.sectionId, nonce: nextNonce() }
            : null,
      })
    },
    [resetSection, nextNonce, dispatch],
  )

  const openSection = useCallback(
    (courseId: string, sectionId: string, jump?: CourseJump): void => {
      dispatch({
        type: 'section/open',
        courseId,
        target: {
          courseId,
          sectionId,
          ...(jump === undefined ? {} : { jump }),
          nonce: nextNonce(),
        },
      })
    },
    [nextNonce, dispatch],
  )

  const buildChatContext = useCallback((): StudentQaContext | null => {
    const current = sectionRef.current
    if (current === null) return null
    const position = getStoredPosition(current.courseId, current.id) ?? 0
    return buildQaContext(current, position, askSelectionRef.current)
  }, [sectionRef, askSelectionRef])

  const onQuestionSent = useCallback((): void => {
    askSelectionRef.current = null
  }, [askSelectionRef])

  const askAboutSection = useCallback((): void => {
    const current = sectionRef.current
    if (current === null) return
    const position = getStoredPosition(current.courseId, current.id) ?? 0
    postStudyContext(buildQaContext(current, position, null))
    askSelectionRef.current = null
    setPrefill(buildAskPrompt(t, null))
    revealChat()
  }, [t, sectionRef, askSelectionRef, revealChat])

  /** 选中即问：选中文本写进对话栏输入框并带上上下文，发送前不消耗额度。 */
  const askWithSelection = useCallback((): void => {
    const current = sectionRef.current
    const text = selectionRef.current
    if (current === null || text === null) return
    const position = getStoredPosition(current.courseId, current.id) ?? 0
    postStudyContext(buildQaContext(current, position, text))
    askSelectionRef.current = text
    setPrefill(buildAskPrompt(t, text))
    revealChat()
    selectionRef.current = null
    dispatch({ type: 'selection/clear' })
    window.getSelection()?.removeAllRanges()
  }, [t, sectionRef, selectionRef, askSelectionRef, revealChat, dispatch])

  return {
    backToList,
    openCourse,
    openSection,
    runPlayback,
    handleClipProgress,
    buildChatContext,
    onQuestionSent,
    askAboutSection,
    askWithSelection,
  }
}
