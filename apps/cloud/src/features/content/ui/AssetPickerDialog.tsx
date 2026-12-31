'use client'

import { routes } from '@/lib/routes'
import { TOUCH_INPUT_QUERY } from '@/lib/breakpoints'
import { useMediaQuery } from '@/lib/use-media-query'
import { useEffect, useRef, useState } from 'react'
import type Hls from 'hls.js'
import type { MediaAssetView, MediaFrameView } from '@trend-suite/contracts'
import { cn } from '@/lib/utils'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { formatMinuteSecond } from '@/features/lib/format'
import { getFrames, listAssets } from '@/features/pipeline/api'
import { getHlsPlayback } from '@/features/courseware/api'
import { planningReadyOf, understandingCountOf } from '@/features/pipeline/ui/processing'
import { EmptyState, Notice } from '@/components/kit/feedback'
import { FormDialog } from '@/components/kit/form-dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import Link from 'next/link'
import { Check, Video } from 'lucide-react'

/**
 * 选素材弹窗（方案页对话区空态入口，教师端需求 T7）：首次打开课程、
 * 还没有大纲时，从素材库（全局视角，跨课可选）勾选用于本课制作的视频。
 * 方格墙呈现：封面取素材第一张关键帧（签名取图地址），悬停即签发 HLS
 * 地址静默内联预览（与教材 ClipCard 同一播放链路）；没跑理解的整卡置灰。
 * 确认制作后由调用方把所选素材作为一条用户消息发进对话流——Agent 依此
 * draft_plan 带参触发起草（目标缺失时它会向教师要）。
 */

const durationBadge = formatMinuteSecond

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

function AssetCard({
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
  const points = understandingCountOf(asset)
  const [preview, setPreview] = useState(false)
  /** 触屏没有真悬停：点选卡片会先触发 mouseenter，开着预览等于点一下就开始
   *  HLS 静默推流（30 分钟视频走流量）——触屏档不开内联预览，点按只勾选。 */
  const touchInput = useMediaQuery(TOUCH_INPUT_QUERY) ?? false

  return (
    <button
      type="button"
      disabled={!ready}
      aria-pressed={picked}
      title={ready ? undefined : '还没跑完理解——先到素材库重跑理解'}
      onClick={onToggle}
      onMouseEnter={() => {
        if (!touchInput) setPreview(true)
      }}
      onMouseLeave={() => setPreview(false)}
      className={cn(
        'relative flex flex-col overflow-hidden rounded-[var(--r-ctrl)] border border-line bg-bg text-left transition-[border-color,box-shadow,transform] duration-150',
        ready
          ? 'cursor-pointer hover:-translate-y-px hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-pri'
          : 'cursor-not-allowed bg-soft opacity-55',
        picked && 'border-pri ring-2 ring-pri-soft',
      )}
    >
      <span className="relative block aspect-video overflow-hidden bg-[linear-gradient(135deg,var(--p-soft),color-mix(in_srgb,var(--p-line)_50%,var(--p-soft)))]">
        {poster ? (
          <img
            src={poster}
            alt=""
            draggable={false}
            loading="lazy"
            className="absolute inset-0 size-full object-cover"
          />
        ) : (
          <span className="absolute inset-0 grid place-items-center text-faint opacity-60" aria-hidden="true">
            <Video className="size-6" strokeWidth={1.6} />
          </span>
        )}
        {preview ? <PreviewVideo assetId={asset.id} /> : null}
        {asset.durationS !== null ? (
          <span className="absolute right-1.5 bottom-1.5 rounded-md bg-[rgba(22,32,58,0.72)] px-1.5 py-px text-[10.5px] text-white tabular-nums">
            {durationBadge(asset.durationS)}
          </span>
        ) : null}
        {picked ? (
          <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-pri text-white">
            <Check className="size-3" strokeWidth={3} aria-hidden="true" />
          </span>
        ) : null}
        {!ready ? (
          <span className="absolute inset-x-0 bottom-0 bg-[rgba(22,32,58,0.62)] py-[3px] text-center text-[11px] text-white">
            需重跑理解
          </span>
        ) : null}
      </span>
      <span className="truncate px-2.5 pt-2 pb-0.5 text-[12.5px] font-semibold text-ink">{asset.fileName}</span>
      <span className="px-2.5 pb-[9px] text-[11.5px] text-mut">
        {asset.courseTitle ? `${asset.courseTitle} · ` : ''}
        {ready ? `${points} 要点` : points > 0 ? '理解未完成' : '需重跑理解'}
      </span>
    </button>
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
        <div className="grid grid-cols-[repeat(auto-fill,minmax(196px,1fr))] gap-3" aria-busy="true">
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
        <div className="grid grid-cols-[repeat(auto-fill,minmax(196px,1fr))] gap-3">
          {assets.map((asset) => (
            <AssetCard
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
