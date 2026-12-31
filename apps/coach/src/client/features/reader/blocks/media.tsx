import React from 'react'
import { SimpleBlock } from './SimpleBlock.js'
import type { BlockProps } from './types.js'

/** 图示：内联 SVG 直接渲染，位图用签名地址（懒加载、不带 referrer）；缺图给占位文案。 */
export function FigureBlock({ block, context }: BlockProps): React.ReactElement {
  const { t, figures } = context
  const figure = figures.find((candidate) => candidate.id === block.attrs.figureId)
  if (figure === undefined || (figure.svg === null && figure.url === null)) {
    return <SimpleBlock block={{ ...block, body: '' }} title={block.attrs.caption ?? t('block.figureMissing')} />
  }
  return (
    <figure className="tc-figure">
      {figure.svg !== null ? (
        <div className="tc-figureSvg" dangerouslySetInnerHTML={{ __html: figure.svg }} />
      ) : (
        <img src={figure.url!} alt={figure.alt} loading="lazy" referrerPolicy="no-referrer" />
      )}
      {figure.caption ? <figcaption>{figure.caption}</figcaption> : null}
    </figure>
  )
}

/** 片段引用块：当前播放的片段高亮，可播放的片段给「播放」按钮。 */
export function ClipBlock({ block, context }: BlockProps): React.ReactElement {
  const { t, clips, activeSegmentId, onPlayClip } = context
  const clip = clips.find(
    (candidate) =>
      candidate.segmentId === block.attrs.unitId || candidate.segmentId === block.attrs.segmentId,
  )
  const label = block.attrs.caption ?? clip?.label ?? t('section.clips')
  const active = clip !== undefined && clip.segmentId === activeSegmentId
  return (
    <div
      className={`tc-directive${active ? ' tc-directiveOn' : ''}`}
      {...(active ? { 'data-clip-active': 'true' } : {})}
    >
      <p className="tc-directiveTitle">{label}</p>
      {clip !== undefined && clip.playable && onPlayClip !== undefined ? (
        <button type="button" className="tc-btn tc-btnSmall" onClick={() => onPlayClip(clip)}>
          {t('section.play')}
        </button>
      ) : null}
    </div>
  )
}
