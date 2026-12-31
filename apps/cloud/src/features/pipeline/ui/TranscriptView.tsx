'use client'

import type { TranscriptResponse } from '@trend-suite/contracts'
import { formatTimestamp } from './processing'

/**
 * ASR 逐字稿（原型 teacher-material 的 .asr）：
 * 转写进行中先到的段落标 partial——可读，但不能作为大纲锁定依据。
 */
export function TranscriptView(props: {
  transcript: TranscriptResponse
}) {
  const { segments, complete } = props.transcript
  if (segments.length === 0) {
    return <p className="py-4 text-center text-[12.5px] text-mut">还没有转写内容。</p>
  }
  const partialCount = segments.filter((s) => s.partial).length

  return (
    <>
      <div className="overflow-hidden rounded-[10px] border border-line bg-bg">
        <div className="flex items-center gap-2 border-b border-line bg-soft px-[11px] py-2 text-[11.5px] text-mut">
          <span>ASR 逐字稿</span>
          <span className="flex-1" />
          <span>{complete ? `${segments.length} 段 · 已定稿` : `${segments.length} 段 · ${partialCount} 段待定稿`}</span>
        </div>
        {segments.map((segment) => (
          <div
            className="grid grid-cols-[62px_46px_minmax(0,1fr)] gap-2 border-b border-line px-[11px] py-[7px] text-[12.5px] leading-[1.7] last:border-b-0"
            key={segment.id}
          >
            <span className="text-[10.5px] text-faint tabular-nums">{formatTimestamp(segment.startMs)}</span>
            <span className="text-[10.5px] text-pri">{segment.speaker ?? '讲师'}</span>
            <span>
              {segment.text}
              {segment.partial ? (
                <span className="ml-1.5 inline-block rounded-full border border-warn/40 bg-warn-soft px-1.5 py-px text-[10px] text-warn">
                  转写中
                </span>
              ) : null}
            </span>
          </div>
        ))}
      </div>
      {!complete ? (
        <p className="mt-2 text-[11.5px] text-warn">
          已转部分可以先看，但暂时不能作为大纲锁定依据——转写完成后本标记消失。
        </p>
      ) : null}
    </>
  )
}
