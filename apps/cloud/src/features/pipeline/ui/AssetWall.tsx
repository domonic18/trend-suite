'use client'

import type { ReactNode } from 'react'
import type { MediaAssetView } from '@trend-suite/contracts'
import { cn } from '@/lib/utils'
import { formatMinuteSecond } from '@/features/lib/format'
import { planningReadyOf, understandingCountOf } from './processing'
import { Check, Video } from 'lucide-react'

/**
 * 素材墙（素材库视角的方格墙）：选素材弹窗与追加素材弹窗共用同一张卡——
 * 封面、时长角标、文件名与理解状态四处同源，调用方只决定「点一下」做什么、
 * 未就绪的素材要不要置灰、封面之上要不要叠悬停预览。
 */

/** 方格墙栅格：窄到一列也撑得住（minmax 下限不超容器宽度）。 */
export const ASSET_WALL_GRID_CLASS = 'grid grid-cols-[repeat(auto-fill,minmax(196px,1fr))] gap-3'

/** 理解状态的默认说法：追加素材弹窗用它（未理解的素材也能选，只是只能「只入库」）。 */
function defaultStatusText(asset: MediaAssetView): string {
  const points = understandingCountOf(asset)
  return planningReadyOf(asset) ? `${points} 要点` : points > 0 ? '理解未完成' : '还没理解'
}

export function AssetCard({
  asset,
  poster,
  picked = false,
  lockUnready = false,
  statusText = defaultStatusText,
  onClick,
  onHoverChange,
  overlay,
}: {
  asset: MediaAssetView
  /** 封面图地址（关键帧或素材自带海报）；没有就留占位图标。 */
  poster: string | null
  /** 已选中：主色描边 + 右上角对勾。 */
  picked?: boolean
  /** 未跑完理解的素材置灰不可点（选素材弹窗）；不传则都可点。 */
  lockUnready?: boolean
  /** 副标题里理解状态的说法（两种弹窗口径不同）。 */
  statusText?: (asset: MediaAssetView) => string
  onClick: () => void
  /** 悬停状态回调（选素材弹窗用它开内联预览；触屏档由调用方自行决定不触发）。 */
  onHoverChange?: (hovered: boolean) => void
  /** 叠在封面上的一层（选素材弹窗的悬停预览）。 */
  overlay?: ReactNode
}) {
  const ready = planningReadyOf(asset)
  const locked = lockUnready && !ready

  return (
    <button
      type="button"
      disabled={locked}
      aria-pressed={picked}
      title={locked ? '还没跑完理解——先到素材库重跑理解' : undefined}
      onClick={onClick}
      onMouseEnter={() => onHoverChange?.(true)}
      onMouseLeave={() => onHoverChange?.(false)}
      className={cn(
        'relative flex flex-col overflow-hidden rounded-[var(--r-ctrl)] border border-line bg-bg text-left transition-[border-color,box-shadow,transform] duration-150',
        locked
          ? 'cursor-not-allowed bg-soft opacity-55'
          : 'cursor-pointer hover:-translate-y-px hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-pri',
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
        {overlay}
        {asset.durationS !== null ? (
          <span className="absolute right-1.5 bottom-1.5 rounded-md bg-[rgba(22,32,58,0.72)] px-1.5 py-px text-[10.5px] text-white tabular-nums">
            {formatMinuteSecond(asset.durationS)}
          </span>
        ) : null}
        {picked ? (
          <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-pri text-white">
            <Check className="size-3" strokeWidth={3} aria-hidden="true" />
          </span>
        ) : null}
        {locked ? (
          <span className="absolute inset-x-0 bottom-0 bg-[rgba(22,32,58,0.62)] py-[3px] text-center text-[11px] text-white">
            需重跑理解
          </span>
        ) : null}
      </span>
      <span className="truncate px-2.5 pt-2 pb-0.5 text-[12.5px] font-semibold text-ink">{asset.fileName}</span>
      <span className="px-2.5 pb-[9px] text-[11.5px] text-mut">
        {asset.courseTitle ? `${asset.courseTitle} · ` : ''}
        {statusText(asset)}
      </span>
    </button>
  )
}
