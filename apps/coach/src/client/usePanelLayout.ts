import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import {
  CHAT_DRAWER_BREAKPOINT,
  CHAT_WIDTH_VAR,
  DEFAULT_LAYOUT,
  LAYOUT_KEY,
  TOC_DRAWER_BREAKPOINT,
  clampChatWidth,
  gridTemplateFor,
  parseLayoutJson,
} from './layout.js'
import type { PanelLayout } from './layout.js'

/** ResizeObserver 首次回调前按桌面宽度处理，避免首帧闪过移动布局。 */
const UNMEASURED_WIDTH = 1280

function readStoredLayout(): PanelLayout {
  try {
    return parseLayoutJson(window.localStorage.getItem(LAYOUT_KEY))
  } catch {
    return { ...DEFAULT_LAYOUT }
  }
}

export interface PanelLayoutController {
  layout: PanelLayout
  /** 容器宽度 > 900：对话栏占列、可拖宽可折叠；否则是抽屉。 */
  desktop: boolean
  /** 容器宽度 > 1100：目录占独立列；否则由 CoursePanel 以抽屉开合。 */
  tocDesktop: boolean
  resizing: boolean
  gridTemplate: (withChat: boolean, withToc?: boolean) => string
  setChatWidth: (width: number) => void
  toggleChat: () => void
  toggleToc: () => void
  startChatDrag: (event: ReactPointerEvent<HTMLDivElement>) => void
  dragMove: (event: ReactPointerEvent<HTMLDivElement>) => void
  dragEnd: () => void
}

/**
 * 面板布局状态：对话栏宽度与目录 / 对话栏折叠态落本机存储（`trend-coach.layout.v1`），
 * 容器宽度用 ResizeObserver 测量；拖动用 pointer capture，移动量按起点差计算。
 * 拖动中只把宽度写进面板主体的 CSS 变量（列宽由它驱动），松手才提交到状态——
 * 整篇课件不必跟着每一帧重渲染。
 */
export function usePanelLayout(
  rootRef: RefObject<HTMLElement | null>,
  bodyRef: RefObject<HTMLElement | null>,
): PanelLayoutController {
  const [layout, setLayout] = useState<PanelLayout>(readStoredLayout)
  const [width, setWidth] = useState(UNMEASURED_WIDTH)
  const [resizing, setResizing] = useState(false)
  const dragRef = useRef<{ pointerId: number; startX: number; startWidth: number; applied: number } | null>(null)

  useEffect(() => {
    const element = rootRef.current
    if (element === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width
      if (next !== undefined && Number.isFinite(next) && next > 0) setWidth(next)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [rootRef])

  useEffect(() => {
    try {
      window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout))
    } catch {
      /* 本机存储不可用时只在内存里保持本次布局 */
    }
  }, [layout])

  const setChatWidth = useCallback((next: number): void => {
    setLayout((previous) => ({ ...previous, chatWidth: clampChatWidth(next) }))
  }, [])

  const toggleChat = useCallback((): void => {
    setLayout((previous) => ({ ...previous, chatCollapsed: !previous.chatCollapsed }))
  }, [])

  const toggleToc = useCallback((): void => {
    setLayout((previous) => ({ ...previous, tocCollapsed: !previous.tocCollapsed }))
  }, [])

  const startChatDrag = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      if (event.button !== 0) return
      event.preventDefault()
      const startWidth = layout.chatCollapsed ? DEFAULT_LAYOUT.chatWidth : layout.chatWidth
      dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth, applied: startWidth }
      event.currentTarget.setPointerCapture(event.pointerId)
      setResizing(true)
    },
    [layout],
  )

  const dragMove = useCallback((event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (drag === null || drag.pointerId !== event.pointerId) return
    const next = clampChatWidth(drag.startWidth + (drag.startX - event.clientX))
    if (next === drag.applied) return
    drag.applied = next
    const body = bodyRef.current
    body?.style.setProperty(CHAT_WIDTH_VAR, `${next}px`)
    body?.querySelector('[data-tc-resizer]')?.setAttribute('aria-valuenow', String(next))
  }, [bodyRef])

  const dragEnd = useCallback((): void => {
    const drag = dragRef.current
    if (drag === null) return
    dragRef.current = null
    setLayout((previous) => ({ ...previous, chatWidth: drag.applied }))
    setResizing(false)
  }, [])

  const gridTemplate = useCallback(
    (withChat: boolean, withToc = withChat): string => gridTemplateFor(width, layout, withChat, withToc),
    [width, layout],
  )

  return {
    layout,
    desktop: width > CHAT_DRAWER_BREAKPOINT,
    tocDesktop: width > TOC_DRAWER_BREAKPOINT,
    resizing,
    gridTemplate,
    setChatWidth,
    toggleChat,
    toggleToc,
    startChatDrag,
    dragMove,
    dragEnd,
  }
}
