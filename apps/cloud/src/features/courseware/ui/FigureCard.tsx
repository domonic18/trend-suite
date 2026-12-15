'use client'

import { Badge } from '@/components/ui/badge'

import type { FigureView } from '@trend-suite/contracts'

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
    <figure className="doc-fig">
      {inlineSvg ? (
        // diagram：模板白名单 + params schema 过关后服务端确定性渲染；
        // svg：模型自绘，服务端清洗器按元素/属性白名单重建后才落库（原文片段不可能存活）。
        <div className="fig-svg" dangerouslySetInnerHTML={{ __html: figure.svg! }} />
      ) : figure.url ? (
        <img src={figure.url} alt={figure.caption} loading="lazy" />
      ) : (
        <div className="fig-empty">该图示尚无可展示的图像</div>
      )}
      <figcaption>
        <Badge className="tag gray">{KIND_LABEL[figure.kind]}</Badge>
        {figure.caption}
      </figcaption>
    </figure>
  )
}
