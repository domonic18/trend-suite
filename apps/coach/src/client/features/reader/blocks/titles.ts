import type { DslBlock } from '@trend-suite/contracts'
import type { Translate } from '../../../lib/errors.js'

export function directiveFallbackTitle(block: DslBlock, t: Translate): string {
  switch (block.directive) {
    case 'think':
      return block.attrs.title ?? t('block.thinking')
    case 'warn':
      return block.attrs.title ?? t('block.warning')
    case 'sidenote':
      return block.attrs.title ?? t('block.note')
    case 'board':
      return block.attrs.title ?? t('block.board')
    case 'annotation':
      return block.attrs.title ?? t('block.annotation')
    case 'replay':
      return block.attrs.title ?? t('block.replay')
    case 'lab':
      return block.attrs.caption ?? t('block.lab')
    default:
      return block.attrs.title ?? block.directive
  }
}

