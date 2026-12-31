import React from 'react'
import type { DslBlock } from '@trend-suite/contracts'
import { Prose } from '../prose.js'

export function SimpleBlock({
  block,
  title,
  tone = '',
  activeSegmentId,
}: {
  block: DslBlock
  title: string
  tone?: string
  activeSegmentId?: string | undefined
}): React.ReactElement {
  return (
    <div className={`tc-directive${tone === '' ? '' : ` tc-directive${tone}`}`}>
      <p className="tc-directiveTitle">{title}</p>
      {block.body.trim() !== '' ? <Prose text={block.body} activeSegmentId={activeSegmentId} /> : null}
    </div>
  )
}

