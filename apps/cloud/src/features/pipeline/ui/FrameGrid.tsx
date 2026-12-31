'use client'

import type { MediaFrameView } from '@trend-suite/contracts'
import { formatTimestamp } from './processing'

/** 关键帧网格（原型 teacher-material 的 .kfgrid）。 */
export function FrameGrid(props: { frames: MediaFrameView[] }) {
  if (props.frames.length === 0) {
    return <p className="py-4 text-center text-[12.5px] text-mut">还没有关键帧。</p>
  }
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
      {props.frames.map((frame) => (
        <figure className="m-0 overflow-hidden rounded-lg border border-line bg-soft" key={frame.id}>
          {/* 帧地址是短时签名地址，浏览器直接取图，不必带会话头 */}
          <img
            src={frame.url}
            alt={`关键帧 ${formatTimestamp(frame.atMs)}`}
            loading="lazy"
            className="block h-[76px] w-full object-cover"
          />
          <figcaption className="flex items-center gap-[5px] border-t border-line bg-bg px-[7px] py-1 text-[10.5px] text-mut">
            <span className="tabular-nums">{formatTimestamp(frame.atMs)}</span>
            {frame.caption ? <span>{frame.caption}</span> : null}
          </figcaption>
        </figure>
      ))}
    </div>
  )
}
