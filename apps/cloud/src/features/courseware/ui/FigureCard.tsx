'use client'

import type { FigureView } from '@trend-suite/contracts'
import { StatusBadge } from '@/components/kit/status-badge'
import { DOC_FIG_CAPTION_CLASS, DOC_FIG_CLASS, DOC_FIG_EMPTY_CLASS, DOC_FIG_MEDIA_CLASS } from './docClasses'

/**
 * 图示卡五路（arch/05 §8）：keyframe 签名帧图、diagram 内联服务端渲好的
 * SVG、svg 经清洗器放行的自由矢量图、generated 装饰图、uploaded 教师上传图——
 * caption 统一走图注位。
 */

const KIND_LABEL: Record<FigureView['kind'], string> = {
  keyframe: '关键帧',
  diagram: '示意图',
  svg: '矢量图',
  generated: '装饰图',
  uploaded: '上传图',
}

export function FigureCard({ figure }: { figure: FigureView }) {
  const inlineSvg = (figure.kind === 'diagram' || figure.kind === 'svg') && figure.svg
  return (
    <figure className={DOC_FIG_CLASS}>
      {inlineSvg ? (
        // diagram：模板白名单 + params schema 过关后服务端确定性渲染；
        // svg：模型自绘，服务端清洗器按元素/属性白名单重建后才落库（原文片段不可能存活）。
        <div
          className="[&_svg]:block [&_svg]:h-auto [&_svg]:w-full [&_svg]:bg-c-bg"
          dangerouslySetInnerHTML={{ __html: figure.svg! }}
        />
      ) : figure.url ? (
        <img className={DOC_FIG_MEDIA_CLASS} src={figure.url} alt={figure.caption} loading="lazy" />
      ) : (
        <div className={DOC_FIG_EMPTY_CLASS}>该图示尚无可展示的图像</div>
      )}
      <figcaption className={DOC_FIG_CAPTION_CLASS}>
        <StatusBadge tone="neutral" dot={false} className="ml-auto">
          {KIND_LABEL[figure.kind]}
        </StatusBadge>
        {figure.caption}
      </figcaption>
    </figure>
  )
}
