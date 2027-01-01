import React from 'react'
import { AnnotationBlock } from './annotation.js'
import { callout } from './callouts.js'
import { ClipBlock, FigureBlock } from './media.js'
import { SimpleBlock } from './SimpleBlock.js'
import { Cards, BigNumbers, Compare, Timeline } from './structured.js'
import { directiveFallbackTitle } from './titles.js'
import type { BlockProps, BlockRenderer } from './types.js'
import { LabBlock, ReplayBlock } from './widgets.js'

/**
 * 指令 → 渲染组件的注册表：契约的指令白名单（V1/V2/V3_DIRECTIVES）在这里各自有落点，
 * 没有注册到的指令退回 SimpleBlock（显示标题与原文，不静默丢内容）。
 * 扩展新指令 = 在这里加一条注册 + 契约侧冻结新版本（test/reader-blocks.test.ts 守覆盖）。
 */
export const BLOCK_RENDERERS: Record<string, BlockRenderer> = {
  cards: Cards,
  bignum: BigNumbers,
  cmp: Compare,
  timeline: Timeline,
  think: callout('Think'),
  warn: callout('Warn'),
  sidenote: callout('Note'),
  board: callout('Board'),
  annotation: AnnotationBlock,
  replay: ReplayBlock,
  lab: LabBlock,
  figure: FigureBlock,
  clip: ClipBlock,
}

/** 单个容器块的渲染入口：按指令查注册表，未注册的走通用回退。 */
export function BlockView({ block, context }: BlockProps): React.ReactElement {
  const Renderer = BLOCK_RENDERERS[block.directive]
  if (Renderer === undefined) {
    return <SimpleBlock block={block} title={directiveFallbackTitle(block, context.t)} />
  }
  return <Renderer block={block} context={context} />
}
