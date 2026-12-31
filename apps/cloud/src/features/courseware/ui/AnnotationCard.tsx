'use client'

import type { DslAnnotationBody } from '@trend-suite/contracts'
import { StatusBadge } from '@/components/kit/status-badge'
import {
  DOC_ANNOTATION_CLASS,
  DOC_ANNOTATION_HEAD_CLASS,
  DOC_ANNOTATION_LABEL_CLASS,
  DOC_ANNOTATION_TERM_CLASS,
  DOC_ANNOTATION_TERMS_CLASS,
} from './docClasses'

/**
 * 老师标注卡（:::annotation，arch/06 §2.2）：日期 + 说明 + 老师原话 + 术语。
 * 标注按**交易日期**定位 K 线（不用 bar 索引——索引会随行情回填漂移），
 * 术语来自课程概念表（服务端已校验全词匹配）。
 */

const KIND_LABELS: Record<string, string> = {
  structure: '结构',
  invalidation: '失效',
  rhythm: '节奏',
}

export function AnnotationCard({
  body,
  kind,
  unitId,
  atMs,
  code,
}: {
  body: DslAnnotationBody
  kind: string
  unitId: string
  atMs: number
  code: string
}) {
  return (
    <div className={DOC_ANNOTATION_CLASS}>
      <div className={DOC_ANNOTATION_HEAD_CLASS}>
        <StatusBadge tone="success" dot={false} className="ml-auto">
          {KIND_LABELS[kind] ?? '标注'}
        </StatusBadge>
        <b className={DOC_ANNOTATION_LABEL_CLASS}>{body.label}</b>
        <span className="font-mono">{body.d}</span>
        <span className="flex-1" />
        <span>
          {code} · 素材单元 {unitId} · {(atMs / 1000).toFixed(1)}s
        </span>
      </div>
      <blockquote>{body.quote}</blockquote>
      <div className={DOC_ANNOTATION_TERMS_CLASS}>
        {body.glossary.map((term) => (
          <span key={term} className={DOC_ANNOTATION_TERM_CLASS}>
            {term}
          </span>
        ))}
      </div>
    </div>
  )
}
