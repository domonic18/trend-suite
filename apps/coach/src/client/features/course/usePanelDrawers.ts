import { useCallback, useEffect } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { nextChatWidth } from './layout.js'
import type { PanelContext } from './panelContext.js'

export interface PanelDrawerActions {
  /** 面包屑点课程名：展开左侧目录，并回到阅读区顶部。 */
  scrollToToc: () => void
  toggleTocPanel: () => void
  toggleChatPanel: () => void
  /** 提问类动作（问本节 / 选中即问）之后让对话栏可见：桌面端展开折叠，窄屏开抽屉。 */
  revealChat: () => void
  onResizerKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void
}

/**
 * 目录与对话栏的开合：宽屏的折叠态持久化在 usePanelLayout，窄屏的抽屉态是面板里的瞬时状态。
 * 两个抽屉互斥（开一个先收另一个），Escape 收起；换课或回到宽屏时收掉对应抽屉。
 */
export function usePanelDrawers(ctx: PanelContext): PanelDrawerActions {
  const { state, dispatch, panel, readRef } = ctx
  const { chatOpen, tocDrawerOpen, activeCourseId } = state

  useEffect(() => {
    if (!chatOpen && !tocDrawerOpen) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') dispatch({ type: 'drawer/closeAll' })
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [chatOpen, tocDrawerOpen, dispatch])

  // 换课或回到宽屏时收掉目录抽屉；宽屏目录列的折叠态单独持久化。
  useEffect(() => {
    dispatch({ type: 'drawer/toc', open: false })
  }, [activeCourseId, dispatch])

  useEffect(() => {
    if (panel.tocDesktop) dispatch({ type: 'drawer/toc', open: false })
  }, [panel.tocDesktop, dispatch])

  useEffect(() => {
    if (panel.desktop) dispatch({ type: 'drawer/chat', open: false })
  }, [panel.desktop, dispatch])

  const scrollToToc = useCallback((): void => {
    if (panel.tocDesktop) {
      if (panel.layout.tocCollapsed) panel.toggleToc()
    } else {
      dispatch({ type: 'drawer/chat', open: false })
      dispatch({ type: 'drawer/toc', open: true })
    }
    readRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [panel, readRef, dispatch])

  const toggleTocPanel = useCallback((): void => {
    dispatch({ type: 'drawer/chat', open: false })
    if (panel.tocDesktop) panel.toggleToc()
    else dispatch({ type: 'drawer/toc', open: !tocDrawerOpen })
  }, [panel, tocDrawerOpen, dispatch])

  const toggleChatPanel = useCallback((): void => {
    dispatch({ type: 'drawer/toc', open: false })
    if (panel.desktop) panel.toggleChat()
    else dispatch({ type: 'drawer/chat', open: !chatOpen })
  }, [panel, chatOpen, dispatch])

  const revealChat = useCallback((): void => {
    dispatch({ type: 'drawer/toc', open: false })
    if (panel.desktop) {
      if (panel.layout.chatCollapsed) panel.toggleChat()
    } else {
      dispatch({ type: 'drawer/chat', open: true })
    }
  }, [panel, dispatch])

  const onResizerKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>): void => {
      const next = nextChatWidth(panel.layout.chatWidth, event.key)
      if (next === null) return
      event.preventDefault()
      panel.setChatWidth(next)
    },
    [panel],
  )

  return { scrollToToc, toggleTocPanel, toggleChatPanel, revealChat, onResizerKeyDown }
}
