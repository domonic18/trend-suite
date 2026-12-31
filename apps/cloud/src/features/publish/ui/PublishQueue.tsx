'use client'

import type { PublishQueueItem } from '@trend-suite/contracts'
import { formatTime } from '@/features/lib/format'
import { APPROVAL_LABELS, readinessTag, STATUS_LABELS } from '../publish-gates'
import { ListPanel, ListPanelItem } from '@/components/kit/list-panel'
import { StatusBadge } from '@/components/kit/status-badge'

/** 发布交接 · 左列课程队列：状态 / 就绪度 / 签批态。 */
export function PublishQueue({
  items,
  selectedId,
  onSelect,
}: {
  items: PublishQueueItem[]
  selectedId: string | null
  onSelect: (courseId: string) => void
}) {
  return (
    <ListPanel ariaLabel="课程队列">
      {items.map((item) => {
        const status = STATUS_LABELS[item.status]
        const approval = APPROVAL_LABELS[item.approval]
        const ready = readinessTag(item)
        return (
          <ListPanelItem key={item.courseId} active={item.courseId === selectedId} onSelect={() => onSelect(item.courseId)}>
            <span className="text-sm font-semibold break-anywhere text-ink">{item.title}</span>
            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-mut">
              <StatusBadge tone={status.tone} dot={false}>
                {status.text}
              </StatusBadge>
              <StatusBadge tone={ready.tone} dot={false}>
                {ready.text}
              </StatusBadge>
              <StatusBadge tone={approval.tone} dot={false}>
                {approval.text}
              </StatusBadge>
              <span>更新于 {formatTime(item.updatedAt)}</span>
            </span>
          </ListPanelItem>
        )
      })}
    </ListPanel>
  )
}
