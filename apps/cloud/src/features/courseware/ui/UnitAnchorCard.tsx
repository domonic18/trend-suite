'use client'

import Link from 'next/link'
import type { SourceUnitView } from '@trend-suite/contracts'
import { routes } from '@/lib/routes'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/kit/status-badge'
import {
  UNIT_CARD_CLASS,
  UNIT_CARD_POINTS_CLASS,
  UNIT_CARD_QUOTE_CLASS,
  UNIT_CARD_TOP_CLASS,
  UNIT_CARD_VISUAL_CLASS,
  UNIT_CARD_VISUAL_LABEL_CLASS,
} from './docClasses'

/**
 * 素材证据锚点卡（验收②）：点正文 [[unit:]] 锚弹出——时间窗、转写原话、
 * 画面描述、讲解要点、跳素材页。「事实可回溯」的落地端点。
 */

function msToClock(ms: number): string {
  const total = Math.round(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function UnitAnchorCard({
  unit,
  courseId,
  onClose,
}: {
  unit: SourceUnitView
  courseId: string
  onClose: () => void
}) {
  return (
    <div className={UNIT_CARD_CLASS}>
      <div className={UNIT_CARD_TOP_CLASS}>
        <StatusBadge tone="neutral" dot={false} className="ml-auto">
          原片 {msToClock(unit.startMs)} ~ {msToClock(unit.endMs)}
        </StatusBadge>
        {unit.playable ? (
          <StatusBadge tone="success" dot={false}>
            可回放
          </StatusBadge>
        ) : (
          <StatusBadge tone="neutral" dot={false}>
            HLS 未产出
          </StatusBadge>
        )}
        <span className="flex-1" />
        <Button variant="link" size="sm" asChild>
          <Link href={routes.workbench.course(courseId)}>打开素材页</Link>
        </Button>
        <Button variant="link" size="sm" onClick={onClose}>
          收起
        </Button>
      </div>
      <blockquote className={UNIT_CARD_QUOTE_CLASS}>{unit.text}</blockquote>
      {unit.visualDesc ? (
        <p className={UNIT_CARD_VISUAL_CLASS}>
          <b className={UNIT_CARD_VISUAL_LABEL_CLASS}>画面</b>
          {unit.visualDesc}
        </p>
      ) : null}
      {unit.chartType ? (
        <p className={UNIT_CARD_VISUAL_CLASS}>
          <b className={UNIT_CARD_VISUAL_LABEL_CLASS}>图表类型</b>
          {unit.chartType}
        </p>
      ) : null}
      {unit.teachingPoints.length > 0 ? (
        <ul className={UNIT_CARD_POINTS_CLASS}>
          {unit.teachingPoints.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
