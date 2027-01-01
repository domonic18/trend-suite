import React from 'react'
import { dslAnnotationBody, parseJsonLenient } from '@trend-suite/contracts'
import { SimpleBlock } from './SimpleBlock.js'
import { directiveFallbackTitle } from './titles.js'
import type { BlockProps } from './types.js'
import type { Translate } from '../../../lib/errors.js'

function annotationKindLabel(kind: string | undefined, t: Translate): string {
  switch (kind) {
    case 'structure':
      return t('block.annotation.structure')
    case 'invalidation':
      return t('block.annotation.invalidation')
    case 'rhythm':
      return t('block.annotation.rhythm')
    default:
      return t('block.annotation')
  }
}

/** v2 老师标注：日期、说明、老师原话与课程术语共用 dslAnnotationBody 契约。 */
export function AnnotationBlock({ block, context }: BlockProps): React.ReactElement {
  let parsed: ReturnType<typeof dslAnnotationBody.safeParse> | null = null
  try {
    parsed = dslAnnotationBody.safeParse(parseJsonLenient(block.body))
  } catch {
    parsed = null
  }
  if (parsed === null || !parsed.success) {
    return <SimpleBlock block={block} title={directiveFallbackTitle(block, context.t)} tone="Annotation" />
  }
  const body = parsed.data
  return (
    <div className="tc-directive tc-directiveAnnotation">
      <div className="tc-annotationHead">
        <span className="tc-annotationKind">{annotationKindLabel(block.attrs.kind, context.t)}</span>
        <b>{body.label}</b>
        <time className="tc-annotationDate" dateTime={body.d}>{body.d}</time>
      </div>
      <blockquote>{body.quote}</blockquote>
      <div className="tc-annotationTerms">
        {body.glossary.map((term) => <span key={term}>{term}</span>)}
      </div>
    </div>
  )
}
