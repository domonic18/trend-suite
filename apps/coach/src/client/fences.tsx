import React from 'react'
import type {
  StudentCitation,
  StudentNearestTopic,
  StudentQaUsage,
} from '@trend-suite/contracts'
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

/** 引用芯片：点击回到对应片段（课程面板内直接定位播放）。 */
export function CitationChips({
  citations,
  t,
}: {
  citations: readonly StudentCitation[]
  t: Translate
}): React.ReactElement {
  return (
    <div className="tc-fenceCitations" role="group" aria-label={t('fence.citations')}>
      {citations.map((citation) => (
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

/** 未覆盖时的相邻知识点建议（点击跳到那节的正文）。 */
export function NearestTopics({
  topics,
  t,
}: {
  topics: readonly StudentNearestTopic[]
  t: Translate
}): React.ReactElement {
  const label = t('ask.nearest')
  return (
    <div className="tc-fenceNearest">
      <span className="tc-fenceNearestLabel">{label}</span>
      <div className="tc-fenceNearestList" role="group" aria-label={label}>
        {topics.map((topic, index) => (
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

/** 本次问答的额度消耗与余额。 */
export function UsageNote({
  usage,
  t,
}: {
  usage: StudentQaUsage
  t: Translate
}): React.ReactElement {
  const { charged, balance } = usage
  return (
    <div className="tc-fenceUsage" role="note">
      {balance === null
        ? t('ask.usageNoBalance', { charged })
        : t('ask.usage', { charged, balance })}
    </div>
  )
}

export function CitationsFenceLayer(props: CoachFenceProps): React.ReactNode {
  const fence = parseCoachFence(props.lang ?? COACH_CITATIONS_FENCE, props.code ?? '')
  if (fence === null || fence.kind !== 'citations') return unparsed(props)
  return <CitationChips citations={fence.citations} t={props.t ?? fallbackT} />
}

export function NearestFenceLayer(props: CoachFenceProps): React.ReactNode {
  const fence = parseCoachFence(props.lang ?? COACH_NEAREST_FENCE, props.code ?? '')
  if (fence === null || fence.kind !== 'nearest') return unparsed(props)
  return <NearestTopics topics={fence.topics} t={props.t ?? fallbackT} />
}

export function UsageFenceLayer(props: CoachFenceProps): React.ReactNode {
  const fence = parseCoachFence(props.lang ?? COACH_USAGE_FENCE, props.code ?? '')
  if (fence === null || fence.kind !== 'usage') return unparsed(props)
  return <UsageNote usage={fence.usage} t={props.t ?? fallbackT} />
}
