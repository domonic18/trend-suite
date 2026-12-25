'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CourseApprovalState,
  CourseReadiness,
  CourseStatus,
  PublishCourseDetailResponse,
  PublishQueueItem,
  ReadinessGate,
} from '@trend-suite/contracts'
import { formatTime } from '@/features/lib/format'
import { ApiError } from '@/features/lib/http'
import {
  getPublishCourseDetail,
  listPublishQueue,
  publishCourse,
  signOffCourse,
  unpublishCourse,
} from '../api'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

/**
 * 运营控制台 · 发布交接（教师端需求 T18；arch/05 §12）：
 * 左列课程队列（状态 / 就绪度 / 签批态），右栏五道门禁汇总、指纹、
 * 签批记录与发布历史；签批终审 → 发布 → 需要的修改先下线再改。
 */

const APPROVAL_TEXT: Record<CourseApprovalState, { text: string; tone: string }> = {
  unsigned: { text: '未签批', tone: 'gray' },
  signed: { text: '已签批', tone: 'ok' },
  stale: { text: '待重签', tone: 'warn' },
}

const STATUS_TEXT: Record<CourseStatus, { text: string; tone: string }> = {
  draft: { text: '草稿', tone: 'draft' },
  published: { text: '已发布', tone: 'published' },
}

const GATE_LABEL: Record<ReadinessGate, string> = {
  figure_unresolved: '图示解析',
  widget_unproven: '课件断言证明',
  clip_invalid: '片段窗',
  annotation_unresolved: '标注接地',
  replay_unproven: '回放定位',
  other: '其他校验',
}

const GATE_ORDER: ReadinessGate[] = [
  'figure_unresolved',
  'widget_unproven',
  'clip_invalid',
  'annotation_unresolved',
  'replay_unproven',
  'other',
]

function readinessTag(item: PublishQueueItem): { text: string; tone: string } {
  if (item.ready) return { text: '✓ 可发布', tone: 'ok' }
  if (item.todoCount > 0) return { text: `${item.todoCount} 项待办`, tone: 'warn' }
  return { text: '制作中', tone: 'gray' }
}

function gateStatus(readiness: CourseReadiness, gate: ReadinessGate) {
  let passed = 0
  for (const section of readiness.sections) {
    const state = section.gates.find((item) => item.gate === gate)
    if (state?.ok ?? true) passed += 1
  }
  const total = readiness.sections.length
  return { ok: passed === total, passed, total }
}

function shortFingerprint(fingerprint: string): string {
  return `${fingerprint.slice(0, 4)} ${fingerprint.slice(4, 8)} …`
}

function readinessText(readiness: CourseReadiness): { text: string; tone: string } {
  if (readiness.ready) return { text: '可发布', tone: 'ok' }
  if (readiness.todoCount > 0) return { text: `${readiness.todoCount} 项待办`, tone: 'warn' }
  return { text: '制作中', tone: 'gray' }
}

/** 发布前置未满足的原因（null = 可以发布）。 */
function publishBlockOf(detail: PublishCourseDetailResponse): string | null {
  const { course, readiness } = detail
  if (course.status !== 'draft') return '课程已发布（需要修改时先下线退回草稿）'
  if (!readiness.ready) {
    return readiness.todoCount > 0
      ? `就绪度未过：还有 ${readiness.todoCount} 项待办`
      : '还没有已生产的节，无法发布'
  }
  if (readiness.approval === 'unsigned') return '尚未签批：先完成签批终审'
  if (readiness.approval === 'stale') return '签批已过期：课程结构已变化，需要重新签批'
  return null
}

/** 签批前置未满足的原因（null = 可以签批）。 */
function signoffBlockOf(readiness: CourseReadiness): string | null {
  if (readiness.ready) return null
  return readiness.todoCount > 0
    ? `就绪度未过：还有 ${readiness.todoCount} 项待办`
    : '还没有已生产的节，无法签批'
}

export function PublishConsolePanel() {
  const [items, setItems] = useState<PublishQueueItem[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<PublishCourseDetailResponse | null>(null)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<'signoff' | 'publish' | 'unpublish' | null>(null)
  const [confirmUnpublish, setConfirmUnpublish] = useState(false)
  const detailSeq = useRef(0)

  const loadQueue = useCallback(async () => {
    try {
      const next = await listPublishQueue()
      setItems(next)
      setListError(null)
      setSelectedId((prev) =>
        prev && next.some((item) => item.courseId === prev) ? prev : (next[0]?.courseId ?? null),
      )
    } catch (err) {
      setListError(err instanceof ApiError ? err.message : '发布队列加载失败')
    }
  }, [])

  const loadDetail = useCallback(async (courseId: string) => {
    const seq = ++detailSeq.current
    try {
      const next = await getPublishCourseDetail(courseId)
      if (detailSeq.current !== seq) return
      setDetail(next)
      setDetailError(null)
    } catch (err) {
      if (detailSeq.current !== seq) return
      setDetail(null)
      setDetailError(err instanceof ApiError ? err.message : '课程详情加载失败')
    }
  }, [])

  useEffect(() => {
    void loadQueue()
  }, [loadQueue])

  useEffect(() => {
    if (!selectedId) {
      setDetail(null)
      return
    }
    setDetail(null)
    void loadDetail(selectedId)
  }, [selectedId, loadDetail])

  async function refreshAll(courseId: string | null) {
    await loadQueue()
    if (courseId) await loadDetail(courseId)
  }

  async function runAction(kind: 'signoff' | 'publish', courseId: string) {
    if (!detail) return
    setBusy(kind)
    setActionError(null)
    setNotice(null)
    try {
      if (kind === 'signoff') {
        await signOffCourse(courseId, detail.readiness.fingerprint)
        setNotice('已签批终审')
      } else {
        await publishCourse(courseId, detail.readiness.fingerprint)
        setNotice('课程已发布：学员端目录立即可见')
      }
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '操作失败')
    } finally {
      await refreshAll(courseId)
      setBusy(null)
    }
  }

  async function runUnpublish(courseId: string) {
    setBusy('unpublish')
    setActionError(null)
    setNotice(null)
    setConfirmUnpublish(false)
    try {
      await unpublishCourse(courseId)
      setNotice('课程已下线：学员端目录不再可见，签批与发布记录保留')
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '下线失败')
    } finally {
      await refreshAll(courseId)
      setBusy(null)
    }
  }

  const publishBlock = detail ? publishBlockOf(detail) : null
  const signoffBlock = detail ? signoffBlockOf(detail.readiness) : null
  const approval = detail ? APPROVAL_TEXT[detail.readiness.approval] : null
  const status = detail ? STATUS_TEXT[detail.course.status] : null
  const readyTag = detail ? readinessText(detail.readiness) : null

  return (
    <section>
      <header className="settings-head">
        <h1>发布交接</h1>
        <span className="text-[12.5px] text-mut">
          签批终审 → 发布上线 → 需要修改时由运营先下线
        </span>
      </header>

      {listError ? (
        <Alert variant="destructive" className="mb-3.5">
          <AlertDescription>{listError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="pub-layout">
        <div>
          <div className="pub-card-head">
            <h3>课程</h3>
            <Button variant="outline" size="sm" onClick={() => void loadQueue()}>
              刷新
            </Button>
          </div>
          {items === null ? (
            <div className="pub-empty">课程加载中…</div>
          ) : items.length === 0 ? (
            <div className="settings-empty">
              <h4>还没有课程</h4>
            </div>
          ) : (
            <div className="pub-list">
              {items.map((item) => {
                const itemStatus = STATUS_TEXT[item.status]
                const itemApproval = APPROVAL_TEXT[item.approval]
                const itemReady = readinessTag(item)
                return (
                  <button
                    key={item.courseId}
                    type="button"
                    className={`pub-item ${item.courseId === selectedId ? 'on' : ''}`}
                    aria-current={item.courseId === selectedId}
                    onClick={() => {
                      setSelectedId(item.courseId)
                      setActionError(null)
                      setNotice(null)
                    }}
                  >
                    <div className="pub-item-top">
                      <span className="pub-item-title">{item.title}</span>
                      <span className={`tag ${itemStatus.tone}`}>{itemStatus.text}</span>
                    </div>
                    <div className="pub-item-meta">
                      <span className={`tag ${itemReady.tone}`}>{itemReady.text}</span>
                      <span className={`tag ${itemApproval.tone}`}>{itemApproval.text}</span>
                      <span>更新于 {formatTime(item.updatedAt)}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div>
          {detailError ? (
            <Alert variant="destructive" className="mb-3.5">
              <AlertDescription>{detailError}</AlertDescription>
            </Alert>
          ) : null}
          {!selectedId ? (
            <div className="pub-empty">从左侧选一门课程查看就绪度与签批记录。</div>
          ) : !detail ? (
            detailError ? null : <div className="pub-empty">课程详情加载中…</div>
          ) : (
            <>
              <div className="pub-card">
                <div className="pub-card-head">
                  <div>
                    <h3>{detail.course.title}</h3>
                    <small>课程 ID {detail.course.id}</small>
                  </div>
                  {status ? <span className={`tag ${status.tone}`}>{status.text}</span> : null}
                </div>

                <div className="pub-card-head" style={{ marginBottom: 8 }}>
                  <div>
                    <b>发布就绪度</b>
                    <small>与发布终检同一批判定：五道门禁 + 终审签批</small>
                  </div>
                  {readyTag ? <span className={`tag ${readyTag.tone}`}>{readyTag.text}</span> : null}
                </div>
                <div className="pub-gates">
                  {GATE_ORDER.map((gate) => {
                    const state = gateStatus(detail.readiness, gate)
                    return (
                      <div
                        key={gate}
                        className={`pub-gate ${state.ok ? 'pub-gate-ok' : 'pub-gate-bad'}`}
                      >
                        <span aria-hidden="true">{state.ok ? '✓' : '✗'}</span>
                        {GATE_LABEL[gate]}
                        <span className="num">
                          {state.total > 0 ? `${state.passed}/${state.total}` : '—'}
                        </span>
                      </div>
                    )
                  })}
                  {approval ? (
                    <div
                      className={`pub-gate ${
                        detail.readiness.approval === 'signed' ? 'pub-gate-ok' : 'pub-gate-bad'
                      }`}
                    >
                      <span aria-hidden="true">
                        {detail.readiness.approval === 'signed' ? '✓' : '✗'}
                      </span>
                      终审签批
                      <span className="num">{approval.text}</span>
                    </div>
                  ) : null}
                </div>
                <p className="note" style={{ marginTop: 10 }}>
                  当前指纹{' '}
                  <code className="pub-fp" title={detail.readiness.fingerprint}>
                    {shortFingerprint(detail.readiness.fingerprint)}
                  </code>
                  （结构改动后签批失效需重新签批；措辞与换图不影响签批）
                </p>
              </div>

              <div className="pub-card">
                <div className="pub-card-head">
                  <div>
                    <h3>签批与发布</h3>
                    <small>发布后教师不可修改；需要修改先下线退回草稿</small>
                  </div>
                </div>
                {actionError ? (
                  <Alert variant="destructive" className="mb-3">
                    <AlertDescription>{actionError}</AlertDescription>
                  </Alert>
                ) : null}
                {notice ? (
                  <Alert className="mb-3 border-transparent bg-success-soft text-success">
                    <AlertDescription>{notice}</AlertDescription>
                  </Alert>
                ) : null}
                <div className="pub-actions" style={{ marginTop: 0 }}>
                  <Button
                    size="sm"
                    disabled={signoffBlock !== null || busy !== null}
                    title={signoffBlock ?? '对当前内容指纹签批（重复签批幂等）'}
                    onClick={() => selectedId && void runAction('signoff', selectedId)}
                  >
                    {busy === 'signoff' ? '签批中…' : '签批终审'}
                  </Button>
                  <Button
                    size="sm"
                    disabled={publishBlock !== null || busy !== null}
                    title={publishBlock ?? '发布到学员端课程目录'}
                    onClick={() => selectedId && void runAction('publish', selectedId)}
                  >
                    {busy === 'publish' ? '发布中…' : '发布'}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={detail.course.status !== 'published' || busy !== null}
                    title={
                      detail.course.status === 'published'
                        ? '下线：退回草稿，学员端目录立即不可见'
                        : '课程未发布，无需下线'
                    }
                    onClick={() => setConfirmUnpublish(true)}
                  >
                    {busy === 'unpublish' ? '下线中…' : '下线'}
                  </Button>
                  {signoffBlock ? <span className="pub-reason">{signoffBlock}</span> : null}
                  {publishBlock ? <span className="pub-reason">{publishBlock}</span> : null}
                </div>
              </div>

              <div className="pub-card">
                <div className="pub-card-head">
                  <h3>审批记录</h3>
                </div>
                {detail.approvals.length === 0 ? (
                  <div className="pub-empty">还没有签批记录</div>
                ) : (
                  <div className="pub-records">
                    {detail.approvals.map((record) => (
                      <div key={record.id} className="pub-record">
                        <span>
                          <b>{record.gate}</b> ·{' '}
                          <code className="pub-fp" title={record.fingerprint}>
                            {record.fingerprint.slice(0, 4)}…
                          </code>
                        </span>
                        <span className="side">
                          {record.approverName ?? '—'} · {formatTime(record.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pub-card">
                <div className="pub-card-head">
                  <h3>发布历史</h3>
                </div>
                {detail.publications.length === 0 ? (
                  <div className="pub-empty">还没有发布记录</div>
                ) : (
                  <div className="pub-records">
                    {detail.publications.map((record) => (
                      <div key={record.id} className="pub-record">
                        <span>
                          <b>{record.action === 'publish' ? '发布' : '下线'}</b> ·{' '}
                          <code className="pub-fp" title={record.fingerprint}>
                            {record.fingerprint.slice(0, 4)}…
                          </code>
                        </span>
                        <span className="side">
                          {record.actorName ?? '—'} · {formatTime(record.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <AlertDialog
                open={confirmUnpublish}
                onOpenChange={(open) => {
                  if (!open) setConfirmUnpublish(false)
                }}
              >
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>下线「{detail.course.title}」？</AlertDialogTitle>
                    <AlertDialogDescription>
                      下线后课程回到草稿，学员端目录立即不可见；教师可继续修改，签批与发布记录保留，内容未变可直接再发布。
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>取消</AlertDialogCancel>
                    <AlertDialogAction
                      disabled={busy === 'unpublish'}
                      onClick={() => {
                        if (selectedId) void runUnpublish(selectedId)
                      }}
                    >
                      确认下线
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
