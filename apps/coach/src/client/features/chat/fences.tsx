import React from 'react'
import type {
  StudentCitation,
  StudentNearestTopic,
  StudentQaUsage,
} from '@trend-suite/contracts'
import type { Translate } from '../../lib/errors.js'
import { requestCoachJump } from '../../lib/jump.js'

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
