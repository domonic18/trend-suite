'use client'

import { Alert, AlertDescription } from '@/components/ui/alert'

import { Button } from '@/components/ui/button'

import { useCallback, useEffect, useRef, useState } from 'react'
import type Hls from 'hls.js'
import type { SourceUnitView } from '@trend-suite/contracts'
import { ApiError } from '@/features/lib/http'
import { getHlsPlayback } from '../api'
import { CLIP_CARD_CLASS, CLIP_HEAD_CLASS, CLIP_PLAY_CLASS, CLIP_VIDEO_CLASS } from './docClasses'

/**
 * 片段卡 :::clip（验收②的播放形态）：素材已产出 HLS 才可播；
 * hls.js 动态 import（仅预览页用），from 秒起播、到 to 秒暂停收起。
 * ▶ 圆钮与「播放片段」按钮同一开关（生产实案 2026-12：▶ 曾是纯装饰，
 * 教师点它没有反应）；签发播放地址期间按钮转忙态，点击必有回音。
 */

export function ClipCard({
  assetId,
  from,
  to,
  caption,
  unit,
}: {
  assetId: string
  from: number
  to: number
  caption: string
  unit: SourceUnitView | undefined
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)

  const teardown = useCallback(() => {
    hlsRef.current?.destroy()
    hlsRef.current = null
    setSrc(null)
  }, [])

  useEffect(() => () => teardown(), [teardown])

  const play = useCallback(async () => {
    setError(null)
    if (!unit?.playable) {
      setError('该素材尚未产出 HLS，无法回放片段')
      return
    }
    setBusy(true)
    try {
      const playback = await getHlsPlayback(assetId)
      setOpen(true)
      setSrc(playback.url)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '播放地址签发失败')
    } finally {
      setBusy(false)
    }
  }, [assetId, unit])

  // 挂载播放器：起播定位 from；越过 to 秒即暂停（片段语义）。
  useEffect(() => {
    if (!src || !open) return
    const video = videoRef.current
    if (!video) return
    let cancelled = false
    void (async () => {
      if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = src
      } else {
        const { default: HlsImpl } = await import('hls.js')
        if (cancelled) return
        if (!HlsImpl.isSupported()) {
          setError('当前浏览器不支持 HLS 回放')
          return
        }
        const hls = new HlsImpl()
        hlsRef.current = hls
        hls.loadSource(src)
        hls.attachMedia(video)
      }
      const onLoaded = () => {
        video.currentTime = from
      }
      const onTime = () => {
        if (video.currentTime >= to) {
          video.pause()
        }
      }
      video.addEventListener('loadeddata', onLoaded)
      video.addEventListener('timeupdate', onTime)
      void video.play().catch(() => undefined)
    })()
    return () => {
      cancelled = true
    }
  }, [src, open, from, to])

  const close = useCallback(() => {
    teardown()
    setOpen(false)
  }, [teardown])

  /** ▶ 圆钮与文字按钮同一开关：开着就收起，没开就签发地址开播。 */
  const toggle = useCallback(() => {
    if (busy) return
    if (open) close()
    else void play()
  }, [busy, open, close, play])

  return (
    <div className={CLIP_CARD_CLASS}>
      <div className={CLIP_HEAD_CLASS}>
        <button
          type="button"
          className={CLIP_PLAY_CLASS}
          onClick={toggle}
          disabled={busy}
          aria-label={open ? '收起片段' : '播放片段'}
        >
          ▶
        </button>
        <div className="flex-1">
          <b className="block text-[12px] text-ink">{caption}</b>
          <small className="text-[10.5px] text-faint">
            原片 {from}s ~ {to}s 片段
          </small>
        </div>
        {open ? (
          <Button variant="link" size="sm" onClick={close}>
            收起
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={() => void play()} disabled={busy}>
            {busy ? '正在打开…' : '播放片段'}
          </Button>
        )}
      </div>
      {error ? <Alert variant="destructive" className="mb-3.5">
      <AlertDescription>{error}</AlertDescription>
    </Alert> : null}
      {open && src ? (
        <div>
          <video ref={videoRef} className={CLIP_VIDEO_CLASS} controls playsInline />
        </div>
      ) : null}
    </div>
  )
}
