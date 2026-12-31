'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { DSL_VERSION, isWorkbenchRole, type RevisionView, type SectionContentView } from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { SectionPreview } from '@/features/courseware/ui/SectionPreview'
import type { DslEditChrome } from '@/features/courseware/ui/DslRenderer'
import { useSession } from '@/features/accounts/SessionProvider'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { useHistory } from '@/features/lib/useHistory'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { Notice } from '@/components/kit/feedback'
import { ConfirmDialog } from '@/components/kit/form-dialog'
import { StatusBadge } from '@/components/kit/status-badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { listSectionRevisions, revertSectionRevision, saveSectionBody } from '../../api'
import { ReadinessChip } from '../readiness/ReadinessChip'
import { Inspector } from './Inspector'
import { REVISION_LABEL, when, type EditTarget } from './labels'
import { SegmentEditor } from './SegmentEditor'
import { spliceSegment } from './pure/segments'

/**
 * 节教材轻量编辑器（教师端需求 T17；arch/05 §12）：包住只读预览——「编辑」进入源码模式，
 * 点段原位换成编辑框（撤销 / 重做走本地历史），「保存」走服务端同一条保存管线
 * （结构守卫 + 完整性增量 + 乐观锁 + 修订留痕）；右栏检查器承载换图 / 上传 / K 线属性等
 * 服务端专用操作，成功即重取正文并以服务端版本为新基线。
 */

const HISTORY_CLASS = 'w-[340px] max-w-[calc(100vw-24px)] overflow-hidden text-[12.5px] text-ink'

export function SectionEditor({ courseId, sectionId }: { courseId: string; sectionId: string }) {
  const { user } = useSession()
  const [content, setContent] = useState<SectionContentView | null>(null)
  const [editing, setEditing] = useState(false)
  const [selected, setSelected] = useState<EditTarget | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [confirmFinish, setConfirmFinish] = useState(false)
  const [pendingRevision, setPendingRevision] = useState<RevisionView | null>(null)
  const history = useHistory<string>('')
  const { present: draftBody, set: setDraft, reset } = history
  const action = usePendingAction()
  const saving = action.pending
  // 历史是旁路：进入编辑或打开弹层才取；失败只在弹层里体现，不打扰编辑。
  const revisions = useAsyncResource(
    async () => (await listSectionRevisions(courseId, sectionId)).revisions,
    [courseId, sectionId],
    { errorMessage: '修订历史加载失败', keepPreviousData: true, enabled: editing || historyOpen },
  )
  const revisionList = revisions.data ?? []

  const canEdit =
    user !== null &&
    isWorkbenchRole(user.role) &&
    content !== null &&
    content.body !== null &&
    content.bodyStatus === 'draft'
  const version = content?.dslVersion ?? DSL_VERSION

  const onContent = useCallback((next: SectionContentView) => setContent(next), [])

  // 服务端正文一到（首载 / 保存 / 回退 / 专用操作后重取）就以它为草稿基线。
  useEffect(() => {
    if (content?.body != null) reset(content.body)
  }, [content, reset])

  const shown = useMemo(
    () => (content && editing ? { ...content, body: draftBody } : content),
    [content, editing, draftBody],
  )

  const ast = useMemo(() => {
    if (shown?.body === null || shown?.body === undefined) return null
    try {
      return parseDsl(shown.body, version)
    } catch {
      return null
    }
  }, [shown, version])

  const selectedSegment = useMemo(() => {
    if (!selected || !ast) return null
    return ast.segments.find((item) => (item.type === 'prose' ? item.line : item.block.line) === selected.line) ?? null
  }, [selected, ast])

  // 选中的段在撤销 / 回退后不在了 → 清掉选中，检查器回空态。
  useEffect(() => {
    if (selected && ast && !selectedSegment) setSelected(null)
  }, [selected, ast, selectedSegment])

  const reloadRevisions = revisions.reload
  const refresh = useCallback(
    (message?: string) => {
      setSelected(null)
      setReloadKey((key) => key + 1)
      if (message) setNotice({ tone: 'ok', text: message })
      reloadRevisions()
    },
    [reloadRevisions],
  )

  useEffect(() => {
    if (!notice || notice.tone !== 'ok') return
    const timer = setTimeout(() => setNotice(null), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  const save = () => {
    if (!content) return
    setNotice(null)
    return action.run(
      'save',
      async () => {
        await saveSectionBody(courseId, sectionId, { body: draftBody, baseHash: content.bodyHash! })
        reset(draftBody)
        setSelected(null)
        setReloadKey((key) => key + 1)
        setNotice({ tone: 'ok', text: '已保存' })
        reloadRevisions()
      },
      { errorMessage: '保存失败' },
    )
  }

  const revert = (revision: RevisionView) =>
    action.run(
      'revert',
      async () => {
        await revertSectionRevision(courseId, sectionId, revision.id)
        refresh(`已回退「${REVISION_LABEL[revision.kind]}」修订`)
      },
      { errorMessage: '回退失败' },
    )

  const lastFigureReplace = revisionList.find((item) => item.kind === 'figure_replace') ?? null

  const dslEdit = useMemo<DslEditChrome | undefined>(() => {
    if (!editing || !content) return undefined
    return {
      selectedKey: selected ? `${selected.kind}-${selected.line}` : null,
      onSelect: (target) => {
        setNotice(null)
        setSelected(target)
      },
      renderSegment: (segment) => {
        if (!selected || selected.kind !== 'prose' || selected.line !== segment.line) return undefined
        return (
          <SegmentEditor
            key={`seg-${segment.line}`}
            segment={segment}
            content={content}
            onApply={(next) => {
              try {
                setDraft(spliceSegment(draftBody, segment, next))
                setSelected(null)
              } catch {
                setNotice({ tone: 'err', text: '段落位置已变化' })
              }
            }}
            onCancel={() => setSelected(null)}
          />
        )
      },
    }
  }, [editing, content, selected, draftBody, setDraft])

  const finish = () => {
    if (content?.body != null) reset(content.body)
    setSelected(null)
    setEditing(false)
    setConfirmFinish(false)
  }

  const shownNotice = action.error ? { tone: 'err' as const, text: action.error } : notice

  const toggle = canEdit ? (
    <>
      {editing ? (
        <>
          <Button
            size="xs"
            variant="ghost"
            disabled={!history.canUndo}
            onClick={() => {
              history.undo()
              setSelected(null)
            }}
          >
            撤销
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={!history.canRedo}
            onClick={() => {
              history.redo()
              setSelected(null)
            }}
          >
            重做
          </Button>
          {history.undoCount > 0 ? (
            <span className="text-[12px] whitespace-nowrap text-warn">{history.undoCount} 处未保存</span>
          ) : null}
          <Button size="xs" disabled={history.undoCount === 0 || saving} onClick={() => void save()}>
            {action.isPending('save') ? '保存中…' : '保存'}
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => (history.undoCount > 0 ? setConfirmFinish(true) : setEditing(false))}
          >
            完成
          </Button>
        </>
      ) : (
        <Button size="xs" onClick={() => setEditing(true)}>
          编辑
        </Button>
      )}
      <Popover open={historyOpen} onOpenChange={setHistoryOpen}>
        <PopoverTrigger asChild>
          <Button size="xs" variant="ghost">
            历史
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className={HISTORY_CLASS}>
          <div className="flex items-center gap-2 border-b border-line bg-soft px-3 py-2.5">
            <b>修订历史</b>
            <span className="text-[11.5px] text-mut">{revisions.data ? `${revisionList.length} 条` : ''}</span>
          </div>
          {revisions.loading ? (
            <p className="p-3 leading-[1.7] text-mut">加载中…</p>
          ) : revisions.error ? (
            <p className="p-3 leading-[1.7] text-mut">{revisions.error}</p>
          ) : revisionList.length === 0 ? (
            <p className="p-3 leading-[1.7] text-mut">还没有修订记录。</p>
          ) : (
            <ul className="m-0 max-h-[60vh] list-none overflow-auto p-0">
              {revisionList.map((item) => (
                <li key={item.id} className="flex flex-col items-start gap-[5px] border-t border-line px-3.5 py-[9px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <b className="text-[12.5px] text-ink">{REVISION_LABEL[item.kind]}</b>
                    {item.structural ? (
                      <StatusBadge tone="neutral" dot={false} className="ml-auto">
                        结构性
                      </StatusBadge>
                    ) : null}
                    <span className="text-[11.5px] text-mut">
                      {item.actorName} · {when(item.createdAt)}
                    </span>
                  </div>
                  {item.note ? <p className="m-0 text-[12px] text-mut">{item.note}</p> : null}
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={saving || history.undoCount > 0}
                    onClick={() => setPendingRevision(item)}
                  >
                    回退
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </PopoverContent>
      </Popover>
    </>
  ) : null

  const aside =
    editing && content ? (
      <Inspector
        courseId={courseId}
        content={content}
        target={selected}
        segmentText={selectedSegment?.type === 'prose' ? selectedSegment.text : null}
        block={selectedSegment?.type === 'block' ? selectedSegment.block : null}
        busy={history.undoCount > 0 || saving}
        canUndoReplace={lastFigureReplace !== null}
        onUndoReplace={() => {
          if (lastFigureReplace) setPendingRevision(lastFigureReplace)
        }}
        onDone={refresh}
      />
    ) : undefined

  return (
    <>
      {shownNotice ? (
        <Notice
          tone={shownNotice.tone === 'err' ? 'error' : 'success'}
          className="mb-3.5"
          onDismiss={() => {
            setNotice(null)
            action.clearError()
          }}
        >
          {shownNotice.text}
        </Notice>
      ) : null}
      <SectionPreview
        courseId={courseId}
        sectionId={sectionId}
        onContent={onContent}
        reloadKey={reloadKey}
        top={({ bodyHash }) => (
          <ReadinessChip courseId={courseId} refreshKey={bodyHash} currentSectionId={sectionId} />
        )}
        edit={
          canEdit
            ? { toggle, aside, draftContent: editing ? (shown ?? undefined) : undefined, dslEdit }
            : undefined
        }
      />
      <ConfirmDialog
        open={confirmFinish}
        onOpenChange={setConfirmFinish}
        title="放弃未保存的改动？"
        description={`有 ${history.undoCount} 处改动还没保存，退出编辑会丢掉它们。`}
        confirmLabel="放弃改动"
        destructive
        onConfirm={finish}
      />
      <ConfirmDialog
        open={pendingRevision !== null}
        onOpenChange={(open) => !open && setPendingRevision(null)}
        title="回退这笔修订？"
        description={`正文、图示与 K 线清单会还原到这笔「${REVISION_LABEL[pendingRevision?.kind ?? 'body']}」之前的样子；回退本身也留痕，还能再回退。`}
        confirmLabel={action.isPending('revert') ? '回退中…' : '回退'}
        onConfirm={() => {
          const revision = pendingRevision
          if (revision && !action.isPending('revert')) void revert(revision).finally(() => setPendingRevision(null))
        }}
      />
    </>
  )
}
