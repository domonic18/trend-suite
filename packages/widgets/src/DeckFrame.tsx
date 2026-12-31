'use client'

import React, { useEffect, useRef, useState } from 'react'
import { DECK_HEIGHT_INITIAL } from '@trend-suite/contracts'
import { clampDeckHeight, parseDeckResize } from './deckHost'
import { hostThemeOf } from './artifactHost'

/**
 * 页版课件宿主（arch/06 §14）：整页在零信任 iframe 里渲染——sandbox="allow-scripts"
 * （无同源、无顶层导航、无弹窗），整页由服务端装配（外壳内联严格 CSP，唯一可执行
 * 脚本是套件），这里只负责注入与桥接。
 *
 * 宿主协议只有两条：桥上报 deck:resize（限幅去抖后设高）、宿主下发 deck:theme
 * （切主题只发消息——srcdoc 任何变更都等于整帧重载）。
 * 消息只认 event.source === 本帧 contentWindow（opaque origin 只能用 '*'，安全靠来源校验）。
 * 首张截图回来之前帧不可见：避免整页样式未就绪时闪一屏白。
 */

const RESIZE_DEBOUNCE_MS = 120

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false
}

export function DeckFrame({
  doc,
  title,
  className = 'deck-host',
}: {
  /** 服务端装配好的整页（含套件与真实行情）。 */
  doc: string
  title: string
  className?: string
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(DECK_HEIGHT_INITIAL)
  const [ready, setReady] = useState(false)

  // 换一节 = 换一份整页：回到初始高度并等新一帧的高度上报。
  useEffect(() => {
    setReady(false)
    setHeight(DECK_HEIGHT_INITIAL)
  }, [doc])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const onMessage = (event: MessageEvent) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return
      const resize = parseDeckResize(event.data)
      if (!resize) return
      const next = clampDeckHeight(resize.height)
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        setHeight(next)
        setReady(true)
      }, RESIZE_DEBOUNCE_MS)
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      if (timer) clearTimeout(timer)
    }
  }, [])

  // 主题同步：宿主主题节点（最近 [data-wb-theme] 与 <html> 的明暗 / class）与系统明暗
  // 偏好变化 → 只发 deck:theme，不重载 srcdoc。
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const push = () => {
      const frame = frameRef.current
      if (!frame?.contentWindow) return
      frame.contentWindow.postMessage({ type: 'deck:theme', theme: hostThemeOf(host, systemPrefersDark()) }, '*')
    }
    push()
    const observer = new MutationObserver(push)
    const themeEl = host.closest('[data-wb-theme]')
    if (themeEl) observer.observe(themeEl, { attributes: true, attributeFilter: ['data-wb-theme', 'class'] })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-wb-theme', 'class'] })
    const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
    media?.addEventListener('change', push)
    return () => {
      observer.disconnect()
      media?.removeEventListener('change', push)
    }
  }, [doc])

  return (
    <div ref={hostRef} className={className}>
      <iframe
        ref={frameRef}
        className="deck-frame"
        title={title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={doc}
        style={{ height, visibility: ready ? 'visible' : 'hidden' }}
      />
    </div>
  )
}
