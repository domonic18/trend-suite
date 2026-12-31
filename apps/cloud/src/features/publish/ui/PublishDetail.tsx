'use client'

import type { PublishCourseDetailResponse } from '@trend-suite/contracts'
import { formatTime } from '@/features/lib/format'
import {
  APPROVAL_LABELS,
  GATE_LABELS,
  GATE_ORDER,
  gateStatus,
  publishBlockOf,
  readinessTag,
  shortFingerprint,
  signoffBlockOf,
  STATUS_LABELS,
} from '../publish-gates'
import { InlineCode } from '@/components/kit/code-block'
import { Notice } from '@/components/kit/feedback'
import { SectionCard } from '@/components/kit/section-card'
import { StatusBadge } from '@/components/kit/status-badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type PublishActionKind = 'signoff' | 'publish' | 'unpublish'

/** 发布交接 · 右栏课程详情：门禁汇总、签批与发布动作、签批记录、发布历史。 */
export function PublishDetail({
  detail,
  busy,
  notice,
  error,
  onSignoff,
  onPublish,
  onUnpublish,
}: {
  detail: PublishCourseDetailResponse
  busy: PublishActionKind | null
  notice: string | null
  error: string | null
  onSignoff: () => void
  onPublish: () => void
  onUnpublish: () => void
}) {
  const { course, readiness } = detail
  const status = STATUS_LABELS[course.status]
  const approval = APPROVAL_LABELS[readiness.approval]
  const ready = readinessTag(readiness)
  const publishBlock = publishBlockOf(course.status, readiness)
  const signoffBlock = signoffBlockOf(readiness)

  return (
    <div className="grid gap-3.5">
      <SectionCard
        title={course.title}
        description={`课程 ID ${course.id}`}
        actions={
          <StatusBadge tone={status.tone} dot={false}>
            {status.text}
          </StatusBadge>
        }
      >
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <b className="text-sm text-ink">发布就绪度</b>
            <p className="m-0 text-xs text-mut">与发布终检同一批判定：五道门禁 + 终审签批</p>
          </div>
          <StatusBadge tone={ready.tone} dot={false}>
            {ready.text}
          </StatusBadge>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {GATE_ORDER.map((gate) => {
            const state = gateStatus(readiness, gate)
            return (
              <div
                key={gate}
                className={cn(
                  'flex items-center gap-1.5 rounded-lg border border-line bg-soft px-2.5 py-2 text-[12.5px]',
                  state.ok ? 'text-ink' : 'border-destructive/40',
                )}
              >
                <span className={state.ok ? 'font-bold text-success' : 'font-bold text-destructive'} aria-hidden="true">
                  {state.ok ? '✓' : '✗'}
                </span>
                {GATE_LABELS[gate]}
                <span
                  className={cn(
                    'ml-auto tabular-nums whitespace-nowrap',
                    state.ok ? 'text-mut' : 'text-destructive',
                  )}
                >
                  {state.total > 0 ? `${state.passed}/${state.total}` : '—'}
                </span>
              </div>
            )
          })}
          <div
            className={cn(
              'flex items-center gap-1.5 rounded-lg border border-line bg-soft px-2.5 py-2 text-[12.5px]',
              readiness.approval === 'signed' ? 'text-ink' : 'border-destructive/40',
            )}
          >
            <span
              className={readiness.approval === 'signed' ? 'font-bold text-success' : 'font-bold text-destructive'}
              aria-hidden="true"
            >
              {readiness.approval === 'signed' ? '✓' : '✗'}
            </span>
            终审签批
            <span
              className={cn(
                'ml-auto tabular-nums whitespace-nowrap',
                readiness.approval === 'signed' ? 'text-mut' : 'text-destructive',
              )}
            >
              {approval.text}
            </span>
          </div>
        </div>

        <p className="mt-2.5 mb-0 text-xs leading-relaxed text-mut">
          当前指纹 <InlineCode title={readiness.fingerprint}>{shortFingerprint(readiness.fingerprint)}</InlineCode>
          （结构改动后签批失效需重新签批；措辞与换图不影响签批）
        </p>
      </SectionCard>

      <SectionCard title="签批与发布" description="发布后教师不可修改；需要修改先下线退回草稿">
        {error ? (
          <Notice tone="error" className="mb-3">
            {error}
          </Notice>
        ) : null}
        {notice ? (
          <Notice tone="success" className="mb-3">
            {notice}
          </Notice>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            disabled={signoffBlock !== null || busy !== null}
            title={signoffBlock ?? '对当前内容指纹签批（重复签批幂等）'}
            onClick={onSignoff}
          >
            {busy === 'signoff' ? '签批中…' : '签批终审'}
          </Button>
          <Button
            size="sm"
            disabled={publishBlock !== null || busy !== null}
            title={publishBlock ?? '发布到学员端课程目录'}
            onClick={onPublish}
          >
            {busy === 'publish' ? '发布中…' : '发布'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={course.status !== 'published' || busy !== null}
            title={
              course.status === 'published' ? '下线：退回草稿，学员端目录立即不可见' : '课程未发布，无需下线'
            }
            onClick={onUnpublish}
          >
            {busy === 'unpublish' ? '下线中…' : '下线'}
          </Button>
          {signoffBlock ? <span className="text-xs text-warn">{signoffBlock}</span> : null}
          {publishBlock ? <span className="text-xs text-warn">{publishBlock}</span> : null}
        </div>
      </SectionCard>

      <SectionCard title="审批记录">
        {detail.approvals.length === 0 ? (
          <p className="m-0 py-3 text-[12.5px] text-mut">还没有签批记录</p>
        ) : (
          <div className="grid">
            {detail.approvals.map((record) => (
              <div
                key={record.id}
                className="flex items-center justify-between gap-2.5 border-b border-line py-1.5 text-[12.5px] last:border-b-0"
              >
                <span>
                  <b>{record.gate}</b> · <InlineCode title={record.fingerprint}>{record.fingerprint.slice(0, 4)}…</InlineCode>
                </span>
                <span className="whitespace-nowrap text-mut">
                  {record.approverName ?? '—'} · {formatTime(record.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard title="发布历史">
        {detail.publications.length === 0 ? (
          <p className="m-0 py-3 text-[12.5px] text-mut">还没有发布记录</p>
        ) : (
          <div className="grid">
            {detail.publications.map((record) => (
              <div
                key={record.id}
                className="flex items-center justify-between gap-2.5 border-b border-line py-1.5 text-[12.5px] last:border-b-0"
              >
                <span>
                  <b>{record.action === 'publish' ? '发布' : '下线'}</b> ·{' '}
                  <InlineCode title={record.fingerprint}>{record.fingerprint.slice(0, 4)}…</InlineCode>
                </span>
                <span className="whitespace-nowrap text-mut">
                  {record.actorName ?? '—'} · {formatTime(record.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  )
}
