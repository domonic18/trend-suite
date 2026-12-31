'use client'

import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePendingAction } from '@/features/lib/usePendingAction'
import {
  getPublishCourseDetail,
  listPublishQueue,
  publishCourse,
  signOffCourse,
  unpublishCourse,
} from '../api'
import { PublishDetail, type PublishActionKind } from './PublishDetail'
import { PublishQueue } from './PublishQueue'
import { AsyncBoundary, EmptyState } from '@/components/kit/feedback'
import { ConfirmDialog } from '@/components/kit/form-dialog'
import { PageHeader } from '@/components/kit/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * 运营控制台 · 发布交接（教师端需求 T18；arch/05 §12）：
 * 左列课程队列（状态 / 就绪度 / 签批态），右栏五道门禁汇总、指纹、
 * 签批记录与发布历史；签批终审 → 发布 → 需要的修改先下线再改。
 */
export function PublishConsolePanel() {
  const queue = useAsyncResource(listPublishQueue, [], { errorMessage: '发布队列加载失败' })
  const action = usePendingAction()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmUnpublish, setConfirmUnpublish] = useState(false)

  const items = queue.data ?? []
  const courseId = items.some((item) => item.courseId === selectedId) ? selectedId : (items[0]?.courseId ?? null)
  const detail = useAsyncResource(
    () => getPublishCourseDetail(courseId as string),
    [courseId],
    { errorMessage: '课程详情加载失败', enabled: courseId !== null },
  )

  const busy = (['signoff', 'publish', 'unpublish'] as const).find((kind) => action.isPending(kind)) ?? null

  function select(nextId: string) {
    setSelectedId(nextId)
    action.clearError()
    setNotice(null)
  }

  function run(kind: PublishActionKind) {
    if (!courseId || !detail.data) return
    const fingerprint = detail.data.readiness.fingerprint
    void action.run(
      kind,
      async () => {
        if (kind === 'signoff') {
          await signOffCourse(courseId, fingerprint)
          setNotice('已签批终审')
        } else if (kind === 'publish') {
          await publishCourse(courseId, fingerprint)
          setNotice('课程已发布：学员端目录立即可见')
        } else {
          await unpublishCourse(courseId)
          setNotice('课程已下线：学员端目录不再可见，签批与发布记录保留')
        }
      },
      { errorMessage: kind === 'unpublish' ? '下线失败' : '操作失败' },
    ).then(() => {
      queue.reload()
      detail.reload()
    })
  }

  return (
    <section className="pb-9">
      <PageHeader
        title="发布交接"
        description="签批终审 → 发布上线 → 需要修改时由运营先下线。"
        actions={
          <Button variant="outline" onClick={queue.reload} disabled={queue.loading || queue.refreshing}>
            <RefreshCw className={queue.refreshing ? 'size-4 animate-spin' : 'size-4'} aria-hidden="true" />
            刷新
          </Button>
        }
      />

      <AsyncBoundary
        loading={queue.loading}
        error={queue.data ? null : queue.error}
        onRetry={queue.reload}
        errorTitle="无法读取发布队列"
        skeleton={
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
            <Skeleton className="h-[320px] rounded-xl" />
            <Skeleton className="h-[420px] rounded-xl" />
          </div>
        }
      >
        {items.length === 0 ? (
          <EmptyState title="还没有课程" description="教师创建课程并完成节生产后，会出现在这里等待签批。" />
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
            <PublishQueue items={items} selectedId={courseId} onSelect={select} />

            <div className="min-w-0">
              {action.error && !detail.data ? (
                <p role="alert" className="m-0 rounded-lg border border-destructive bg-danger-soft px-3 py-2 text-[12.5px] text-destructive">
                  {action.error}
                </p>
              ) : null}
              <AsyncBoundary
                loading={detail.loading}
                error={detail.data ? null : detail.error}
                onRetry={detail.reload}
                errorTitle="无法读取课程详情"
                skeleton={<Skeleton className="h-[420px] rounded-xl" />}
              >
                {detail.data ? (
                  <PublishDetail
                    detail={detail.data}
                    busy={busy}
                    notice={notice}
                    error={action.error}
                    onSignoff={() => run('signoff')}
                    onPublish={() => run('publish')}
                    onUnpublish={() => setConfirmUnpublish(true)}
                  />
                ) : null}
              </AsyncBoundary>
            </div>
          </div>
        )}
      </AsyncBoundary>

      <ConfirmDialog
        open={confirmUnpublish}
        onOpenChange={setConfirmUnpublish}
        title={`下线「${detail.data?.course.title ?? ''}」？`}
        description="下线后课程回到草稿，学员端目录立即不可见；教师可继续修改，签批与发布记录保留，内容未变可直接再发布。"
        confirmLabel={busy === 'unpublish' ? '下线中…' : '确认下线'}
        destructive
        onConfirm={() => {
          setConfirmUnpublish(false)
          run('unpublish')
        }}
      />
    </section>
  )
}
