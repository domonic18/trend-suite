import React from 'react'
import { SimpleBlock } from './SimpleBlock.js'
import { directiveFallbackTitle } from './titles.js'
import type { BlockRenderer } from './types.js'

/** 提示类容器块（think / warn / sidenote / board / annotation）：同一外壳，只是语义色不同。 */
export function callout(tone: string): BlockRenderer {
  return function Callout({ block, context }): React.ReactElement {
    return (
      <SimpleBlock
        block={block}
        title={directiveFallbackTitle(block, context.t)}
        tone={tone}
        activeSegmentId={context.activeSegmentId}
      />
    )
  }
}
