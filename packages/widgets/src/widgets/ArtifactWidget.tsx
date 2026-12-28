'use client'

import React, { useEffect, useRef, useState } from 'react'
import { ARTIFACT_HEIGHT_INITIAL, assembleArtifactDoc, type WidgetView } from '@trend-suite/contracts'
import { clampArtifactHeight, hostThemeOf, parseArtifactResize, readArtifactVars } from '../artifactHost'

/**
 * 互动实验宿主（interactive-artifact，arch/06 §11.1）：零信任 iframe——
 * sandbox="allow-scripts"（无同源、无顶层导航、无弹窗）+ 外壳内联严格 CSP，
 * 模型 HTML 经 assembleArtifactDoc 重建外壳后以 srcdoc 注入。
 *
 * 宿主协议只有两条：桥上报 artifact:resize（限幅去抖后设高）、宿主下发
 * artifact:theme（切主题只发消息——srcdoc 任何变更都等于整帧重载）。
 * 消息只认 event.source === 本帧 contentWindow（opaque origin 只能用 '*'，安全靠来源校验）。
 * 导航守卫：首次 load 之后的每次 load 都视为帧内自导航 / 被替换——重挂 srcdoc，
 * 累计超 RELOAD_LIMIT 次即禁用（静态安检已禁 location 写入，这里是兜底）。
 */

const RELOAD_LIMIT = 3
const RESIZE_DEBOUNCE_MS = 120

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false
}

export function ArtifactWidget({ widget }: { widget: WidgetView }) {
  const spec = widget.spec
  const hostRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const loadsRef = useRef(0)
  const [doc, setDoc] = useState<string | null>(null)
  const [generation, setGeneration] = useState(0)
  const [height, setHeight] = useState(ARTIFACT_HEIGHT_INITIAL)
  const [blocked, setBlocked] = useState(false)

  // 挂载后才组 srcdoc：主题与变量要从宿主计算样式读（SSR 阶段没有，首帧渲染占位）。
  useEffect(() => {
    const host = hostRef.current
    if (!host || spec.type !== 'interactive-artifact') return
    setDoc(
      assembleArtifactDoc({
        html: spec.html,
        title: spec.title,
        theme: hostThemeOf(host, systemPrefersDark()),
        vars: readArtifactVars(host),
        stocks: widget.stockBars ?? [],
      }),
    )
  }, [spec, widget.stockBars])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const onMessage = (event: MessageEvent) => {
      if (!frameRef.current || event.source !== frameRef.current.contentWindow) return
      const resize = parseArtifactResize(event.data)
      if (!resize) return
      const next = clampArtifactHeight(resize.height)
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        setHeight(next)
      }, RESIZE_DEBOUNCE_MS)
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      if (timer) clearTimeout(timer)
    }
  }, [])

  // 主题同步：宿主主题节点（最近 [data-wb-theme] 与 <html> 的明暗 / class）、最近 .theme-scope 的
  // class（课程色）变化，以及系统明暗偏好变化 → 重读变量、只发消息，不重载 srcdoc。
  useEffect(() => {
    const host = hostRef.current
    if (!host || doc === null) return
    const push = () => {
      const frame = frameRef.current
      if (!frame?.contentWindow) return
      frame.contentWindow.postMessage(
        { type: 'artifact:theme', theme: hostThemeOf(host, systemPrefersDark()), vars: readArtifactVars(host) },
        '*',
      )
    }
    const observer = new MutationObserver(push)
    const themeEl = host.closest('[data-wb-theme]')
    if (themeEl) observer.observe(themeEl, { attributes: true, attributeFilter: ['data-wb-theme', 'class'] })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-wb-theme', 'class'] })
    const scope = host.closest('.theme-scope')
    if (scope) observer.observe(scope, { attributes: true, attributeFilter: ['class'] })
    const media =
      typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
    media?.addEventListener('change', push)
    return () => {
      observer.disconnect()
      media?.removeEventListener('change', push)
    }
  }, [doc])

  if (spec.type !== 'interactive-artifact') return null

  const onLoad = () => {
    loadsRef.current += 1
    if (loadsRef.current === 1) return
    if (loadsRef.current > RELOAD_LIMIT) {
      setBlocked(true)
      return
    }
    setGeneration((current) => current + 1)
  }

  if (blocked) {
    return <div className="artifact-blocked">这个互动实验多次尝试离开沙箱，已停用——请刷新页面重试。</div>
  }
  // 占位也挂在宿主 div 里：组 srcdoc 的 effect 要从它读计算样式（主题与变量）。
  return (
    <div ref={hostRef} className="artifact-host">
      {doc === null ? (
        <div className="artifact-placeholder" style={{ height: ARTIFACT_HEIGHT_INITIAL }} />
      ) : (
        <iframe
          key={generation}
          ref={frameRef}
          className="artifact-frame"
          title={spec.title}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={doc}
          style={{ height }}
          onLoad={onLoad}
        />
      )}
    </div>
  )
}
