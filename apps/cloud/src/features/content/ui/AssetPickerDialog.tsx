'use client'

import { routes } from '@/lib/routes'
import { TOUCH_INPUT_QUERY } from '@/lib/breakpoints'
import { useMediaQuery } from '@/lib/use-media-query'
import { useEffect, useRef, useState } from 'react'
import type Hls from 'hls.js'
import type { MediaAssetView, MediaFrameView } from '@trend-suite/contracts'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { getFrames, listAssets } from '@/features/pipeline/api'
import { getHlsPlayback } from '@/features/courseware/api'
import { planningReadyOf, understandingCountOf } from '@/features/pipeline/ui/processing'
import { ASSET_WALL_GRID_CLASS, AssetCard } from '@/features/pipeline/ui/AssetWall'
import { EmptyState, Notice } from '@/components/kit/feedback'
import { FormDialog } from '@/components/kit/form-dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import Link from 'next/link'
import { Video } from 'lucide-react'

/**
 * 选素材弹窗（方案页对话区空态入口，教师端需求 T7）：首次打开课程、
 * 还没有大纲时，从素材库（全局视角，跨课可选）勾选用于本课制作的视频。
 * 方格墙呈现：封面取素材第一张关键帧（签名取图地址），悬停即签发 HLS
 * 地址静默内联预览（与教材 ClipCard 同一播放链路）；没跑理解的整卡置灰。
 * 确认制作后由调用方把所选素材作为一条用户消息发进对话流——Agent 依此
 * draft_plan 带参触发起草（目标缺失时它会向教师要）。
 */

/** 素材墙数据：全部素材 + 每份的最早一张关键帧（签名取图地址；取不到就留占位图标）。 */
async function loadAssetWall(): Promise<{ assets: MediaAssetView[]; posters: Record<string, string> }> {
  const assets = await listAssets()
  const entries = await Promise.all(
    assets.map(async (asset): Promise<[string, string] | null> => {
      try {
        const frames = (await getFrames(asset.id)).items
        const first = frames.reduce<MediaFrameView | null>(
          (best, frame) => (!best || frame.atMs < best.atMs ? frame : best),
          null,
        )
        return first ? [asset.id, first.url] : null
      } catch {
        return null
      }
    }),
  )
  return {
    assets,
    posters: Object.fromEntries(entries.filter((entry): entry is [string, string] => entry !== null)),
  }
}

/** 悬停预览：现签播放地址 + hls.js 静默内联播放；拿不到地址就留在封面。 */
function PreviewVideo({ assetId }: { assetId: string }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    let cancelled = false
    void (async () => {
      try {
        const playback = await getHlsPlayback(assetId)
        if (cancelled) return
        if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = playback.url
        } else {
          const { default: HlsImpl } = await import('hls.js')
          if (cancelled) return
          if (!HlsImpl.isSupported()) {
            setFailed(true)
            return
          }
          const hls = new HlsImpl()
          hlsRef.current = hls
          hls.loadSource(playback.url)
          hls.attachMedia(video)
        }
        void video.play().catch(() => undefined)
      } catch {
        if (!cancelled) setFailed(true)
      }
    })()
    return () => {
      cancelled = true
      hlsRef.current?.destroy()
      hlsRef.current = null
      video.removeAttribute('src')
      video.load()
    }
  }, [assetId])

  if (failed) return null
  return <video ref={videoRef} className="absolute inset-0 size-full object-cover" muted playsInline />
}

/** 选素材卡：在共用素材卡之上叠悬停预览。 */
function PickerCard({
  asset,
  poster,
  picked,
  onToggle,
}: {
  asset: MediaAssetView
  poster: string | null
  picked: boolean
  onToggle: () => void
}) {
  const ready = planningReadyOf(asset)
  const [preview, setPreview] = useState(false)
  /** 触屏没有真悬停：点选卡片会先触发 mouseenter，开着预览等于点一下就开始
   *  HLS 静默推流（30 分钟视频走流量）——触屏档不开内联预览，点按只勾选。 */
  const touchInput = useMediaQuery(TOUCH_INPUT_QUERY) ?? false

  return (
    <AssetCard
      asset={asset}
      poster={poster}
      picked={picked}
      lockUnready
      statusText={() => (ready ? `${understandingCountOf(asset)} 要点` : '需重跑理解')}
      onClick={onToggle}
      onHoverChange={(hovered) => {
        if (hovered && touchInput) return
        setPreview(hovered)
      }}
      overlay={preview ? <PreviewVideo assetId={asset.id} /> : null}
    />
  )
}

export function AssetPickerDialog({
  open,
  onClose,
  onConfirm,
}: {
  open: boolean
  onClose: () => void
  /** 确认制作：带回全部勾选的素材（已过可规划门控）。 */
  onConfirm: (assets: MediaAssetView[]) => void
}) {
  // 每次打开重拉素材墙（deps = open）；关闭时不发请求。
  const resource = useAsyncResource(loadAssetWall, [open], {
    enabled: open,
    errorMessage: '素材列表加载失败',
  })
  const [picked, setPicked] = useState<string[]>([])

  // 每次打开从空选区开始。
  useEffect(() => {
    if (open) setPicked([])
  }, [open])

  const assets = resource.data?.assets ?? []
  const posters = resource.data?.posters ?? {}
  const pickedAssets = assets.filter((asset) => picked.includes(asset.id))
  const canConfirm = pickedAssets.length > 0 && pickedAssets.every(planningReadyOf)

  function toggle(id: string) {
    setPicked((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  function confirm() {
    if (!canConfirm) return
    onClose()
    onConfirm(pickedAssets)
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="选择素材，开始制作"
      description="从素材库勾选用于本课制作的视频（可跨课、可多选）"
      size="lg"
      onSubmit={(event) => {
        event.preventDefault()
        confirm()
      }}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={!canConfirm} title={pickedAssets.length === 0 ? '先勾选素材' : undefined}>
            确认制作（已选 {pickedAssets.length} 份）
          </Button>
        </>
      }
    >
      {resource.error ? (
        <Notice tone="error" className="mb-3.5">
          {resource.error}
        </Notice>
      ) : null}
      {resource.loading ? (
        <div className={ASSET_WALL_GRID_CLASS} aria-busy="true">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <Skeleton key={index} className="h-[168px] rounded-[var(--r-ctrl)]" />
          ))}
        </div>
      ) : assets.length === 0 ? (
        <EmptyState
          icon={Video}
          title="素材库还没有视频"
          description="先到素材库上传课程视频，再回来勾选"
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={routes.workbench.library} onClick={() => onClose()}>
                去素材库上传
              </Link>
            </Button>
          }
        />
      ) : (
        <div className={ASSET_WALL_GRID_CLASS}>
          {assets.map((asset) => (
            <PickerCard
              key={asset.id}
              asset={asset}
              poster={posters[asset.id] ?? null}
              picked={picked.includes(asset.id)}
              onToggle={() => toggle(asset.id)}
            />
          ))}
        </div>
      )}
    </FormDialog>
  )
}
