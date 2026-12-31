'use client'

import type { DslBlock, SectionContentView } from '@trend-suite/contracts'
import type { EditTarget } from './labels'
import { FigurePanel } from './inspector/FigurePanel'
import { KlinePanel } from './inspector/KlinePanel'
import { ProseInfo } from './inspector/ProseInfo'

/**
 * 检查器（教师端需求 T17；arch/06 §2.0）：钉在预览页右栏，随选中对象切换——
 * 文本段给元素 / 来源素材 / 保护提示；图示给素材库（跨节选图 = 复制进本节）、
 * 上传即替换、删图、回退上一次换图；回放块给案例股代码 / 周期 / 起始时间与行情状态，
 * 「保存并重读」走服务端复检 + 重证断言。正文有未保存改动时服务端专用操作先等保存。
 *
 * 三个面板各一个文件（inspector/），这里只做分发与共用常量。
 */

const EMPTY_CLASS = 'flex flex-col gap-2 px-4 py-3.5 text-[12.5px] text-mut [&_b]:text-[13px] [&_b]:text-ink [&_p]:m-0'

export function Inspector({
  courseId,
  content,
  target,
  segmentText,
  block,
  busy,
  canUndoReplace,
  onUndoReplace,
  onDone,
}: {
  courseId: string
  content: SectionContentView
  target: EditTarget | null
  segmentText: string | null
  block: DslBlock | null
  /** 正文有未保存改动：换图 / K 线等专用操作等保存或撤销后再做（它们按库内正文定位）。 */
  busy: boolean
  canUndoReplace: boolean
  onUndoReplace: () => void
  onDone: (message?: string) => void
}) {
  if (!target) {
    return (
      <div className={EMPTY_CLASS}>
        <b>检查器</b>
        <p>点正文段落原位改措辞与样式；点图示角标换图 / 上传 / 删除；点「K 线」角标调代码、周期与起始时间。</p>
        <p>事实段（带证据锚）只放行措辞与样式；容器块不可手改。</p>
      </div>
    )
  }
  if (busy) {
    return <div className={EMPTY_CLASS}>正文有未保存的改动——先在顶栏保存或撤销，再换图 / 调 K 线。</div>
  }
  if (target.kind === 'prose') {
    return segmentText === null ? null : <ProseInfo content={content} text={segmentText} />
  }
  if (!block) return null
  if (target.kind === 'figure') {
    return (
      <FigurePanel
        key={`figure-${block.line}`}
        courseId={courseId}
        content={content}
        block={block}
        canUndoReplace={canUndoReplace}
        onUndoReplace={onUndoReplace}
        onDone={onDone}
      />
    )
  }
  return <KlinePanel key={`replay-${block.line}`} courseId={courseId} content={content} block={block} onDone={onDone} />
}
