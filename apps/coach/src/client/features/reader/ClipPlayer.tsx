import React, { useEffect, useRef, useState } from 'react'
import Hls from 'hls.js'
import type { StudentPlayback } from '@trend-suite/contracts'
import type { Translate } from '../../lib/errors.js'
import { formatClock } from '../../lib/format.js'
import { AlertIcon, PlayIcon } from '../../lib/icons.js'

type PlayerStatus = 'loading' | 'ready' | 'ended' | 'error'

/**
 * 引用片段播放器：进入即定位到 fromMs，到 toMs 自动暂停。
 * 原生 HLS（Safari）优先，其余 Chromium/Electron 用 hls.js；播放免费。
 */
export function ClipPlayer({
  playback,
  t,
  onProgress,
  autoplay = true,
}: {
  playback: StudentPlayback
  t: Translate
  /** 用视频实际位置上报进度（暂停/播完都会回调），避免把"只看几秒"记成看完。 */
  onProgress?: (positionMs: number) => void
  /** 定位到 fromMs 后是否自动起播；进节默认只定位，引用回跳才自动播放。 */
  autoplay?: boolean
}): React.ReactElement {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const progressCallback = useRef(onProgress)
  progressCallback.current = onProgress
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState<PlayerStatus>('loading')
  const [failure, setFailure] = useState<string>('')

  useEffect(() => {
    const video = videoRef.current
    if (video === null) return
    let disposed = false
    let finished = false
    let started = false
    let hls: Hls | undefined
    setStatus('loading')
    setFailure('')

    const begin = (): void => {
      if (disposed || started) return
      started = true
      try {
        video.currentTime = playback.fromMs / 1000
      } catch {
        // 元数据尚未就绪时，由 loadedmetadata 再试一次。
        started = false
        return
      }
      setStatus('ready')
      if (autoplay) {
        void video.play().catch(() => {
          // 自动播放被拦截时保留原生控件，学员点播放即可；定位已经生效。
          setStatus('ready')
        })
      }
    }
    const onTimeUpdate = (): void => {
      if (disposed || finished) return
      const atMs = video.currentTime * 1000
      if (atMs >= playback.toMs - 30) {
        finished = true
        video.pause()
        try {
          video.currentTime = playback.toMs / 1000
        } catch {
          // 当前帧不在可精确定位的范围时保持已暂停即可。
        }
        setStatus('ended')
        progressCallback.current?.(playback.toMs)
      }
    }
    const onPause = (): void => {
      if (disposed || finished) return
      progressCallback.current?.(Math.round(video.currentTime * 1000))
    }
    const onPlaying = (): void => {
      if (!disposed && !finished) setStatus('ready')
    }
    const onMediaError = (): void => {
      if (disposed) return
      setFailure(t('player.loadFailed'))
      setStatus('error')
    }
    const onLoaded = (): void => begin()

    video.addEventListener('timeupdate', onTimeUpdate)
    video.addEventListener('playing', onPlaying)
    video.addEventListener('pause', onPause)
    video.addEventListener('error', onMediaError)
    video.addEventListener('loadedmetadata', onLoaded)

    if (video.canPlayType('application/vnd.apple.mpegurl') !== '') {
      video.src = playback.url
      video.load()
    } else if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true })
      hls.on(Hls.Events.MANIFEST_PARSED, () => begin())
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal || disposed) return
        setFailure(t('player.loadFailed'))
        setStatus('error')
        hls?.destroy()
      })
      hls.loadSource(playback.url)
      hls.attachMedia(video)
    } else {
      setFailure(t('player.unsupported'))
      setStatus('error')
    }

    return () => {
      disposed = true
      video.removeEventListener('timeupdate', onTimeUpdate)
      video.removeEventListener('playing', onPlaying)
      video.removeEventListener('pause', onPause)
      video.removeEventListener('error', onMediaError)
      video.removeEventListener('loadedmetadata', onLoaded)
      hls?.destroy()
      video.removeAttribute('src')
      video.load()
    }
  }, [attempt, autoplay, playback.fromMs, playback.toMs, playback.url, t])

  return (
    <div className="tc-player">
      <video
        ref={videoRef}
        controls
        playsInline
        preload="metadata"
        aria-label={t('player.boundary', {
          start: formatClock(playback.fromMs),
          end: formatClock(playback.toMs),
        })}
      />
      <div className="tc-playerBody">
        <p className="tc-playerStatus">
          {status === 'loading' ? (
            <>
              <span className="tc-spinner tc-spinnerSm" aria-hidden="true" />
              {t('player.loading')}
            </>
          ) : status === 'ready' ? (
            <>
              <PlayIcon size={13} />
              {t('player.ready', {
                start: formatClock(playback.fromMs),
                end: formatClock(playback.toMs),
              })}
            </>
          ) : status === 'ended' ? (
            t('player.ended')
          ) : (
            <span className="tc-error">
              <AlertIcon size={13} /> {t('player.error', { message: failure })}
            </span>
          )}
        </p>
        {status === 'error' ? (
          <div className="tc-actions">
            <button
              type="button"
              className="tc-btn tc-btnSmall"
              onClick={() => setAttempt((value) => value + 1)}
            >
              {t('player.retry')}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
