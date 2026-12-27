import React from 'react'
import {
  COACH_CITATIONS_FENCE,
  COACH_NEAREST_FENCE,
  COACH_USAGE_FENCE,
} from '../shared/model.js'
import type { Translate } from './errors.js'
import { parseCoachFence } from './fence-model.js'
import { requestCoachJump } from './jump.js'

export interface CoachFenceProps {
  lang?: string
  code?: string
  streaming?: boolean
  children?: React.ReactNode
  t?: Translate
}

const fallbackT: Translate = (key) => key

function unparsed(props: CoachFenceProps): React.ReactNode {
  return props.streaming === true ? null : (props.children ?? null)
}

export function CitationsFenceLayer(props: CoachFenceProps): React.ReactNode {
  const fence = parseCoachFence(props.lang ?? COACH_CITATIONS_FENCE, props.code ?? '')
  if (fence === null || fence.kind !== 'citations') return unparsed(props)
  const t = props.t ?? fallbackT
  return (
    <div className="tc-fenceCitations" role="group" aria-label={t('fence.citations')}>
      {fence.citations.map((citation) => (
        <button
          key={`${citation.segmentId}-${citation.number}`}
          type="button"
          className="tc-fenceChip"
          title={`${citation.sectionTitle} · ${citation.label}`}
          onClick={() => requestCoachJump({ kind: 'citation', citation })}
        >
          <b>{citation.number}</b>
          <span>
            {citation.label} · {citation.sectionTitle}
          </span>
        </button>
      ))}
    </div>
  )
}

export function NearestFenceLayer(props: CoachFenceProps): React.ReactNode {
  const fence = parseCoachFence(props.lang ?? COACH_NEAREST_FENCE, props.code ?? '')
  if (fence === null || fence.kind !== 'nearest') return unparsed(props)
  const t = props.t ?? fallbackT
  const label = t('ask.nearest')
  return (
    <div className="tc-fenceNearest">
      <span className="tc-fenceNearestLabel">{label}</span>
      <div className="tc-fenceNearestList" role="group" aria-label={label}>
        {fence.topics.map((topic, index) => (
          <button
            key={`${topic.courseId ?? 'course'}-${topic.sectionId}-${index}`}
            type="button"
            className="tc-fenceSuggestion"
            onClick={() => requestCoachJump({ kind: 'section', topic })}
          >
            《{topic.title}》
          </button>
        ))}
      </div>
    </div>
  )
}

export function UsageFenceLayer(props: CoachFenceProps): React.ReactNode {
  const fence = parseCoachFence(props.lang ?? COACH_USAGE_FENCE, props.code ?? '')
  if (fence === null || fence.kind !== 'usage') return unparsed(props)
  const t = props.t ?? fallbackT
  const { charged, balance } = fence.usage
  return (
    <div className="tc-fenceUsage" role="note">
      {balance === null
        ? t('ask.usageNoBalance', { charged })
        : t('ask.usage', { charged, balance })}
    </div>
  )
}
