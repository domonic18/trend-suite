'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  DSL_VERSION,
  isWorkbenchRole,
  type RevisionView,
  type SectionContentView,
} from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { SectionPreview } from '@/features/courseware/ui/SectionPreview'
import type { DslEditChrome } from '@/features/courseware/ui/DslRenderer'
import { useSession } from '@/features/accounts/SessionProvider'
import { ApiError } from '@/features/lib/http'
import { useHistory } from '@/features/lib/useHistory'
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
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { listSectionRevisions, revertSectionRevision, saveSectionBody } from '../../api'
import { ReadinessChip } from '../readiness/ReadinessChip'
import { Inspector, REVISION_LABEL, when, type EditTarget } from './Inspector'
import { SegmentEditor } from './SegmentEditor'
import { spliceSegment } from './pure/segments'

/**
 * 节教材轻量编辑器（教师端需求 T17；arch/05 §12）：包住只读预览——「编辑」进入源码模式，
 * 点段原位换成编辑框（撤销 / 重做走本地历史），「保存」走服务端同一条保存管线
 * （结构守卫 + 完整性增量 + 乐观锁 + 修订留痕）；右栏检查器承载换图 / 上传 / K 线属性等
 * 服务端专用操作，成功即重取正文并以服务端版本为新基线。
 */

export function SectionEditor({ courseId, sectionId }: { courseId: string; sectionId: string }) {
  const { user } = useSession()
  const [content, setContent] = useState<SectionContentView | null>(null)
  const [editing, setEditing] = useState(false)
  const [selected, setSelected] = useState<EditTarget | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [revisions, setRevisions] = useState<RevisionView[] | null>(null)
  const [confirm, setConfirm] = useState<{ kind: 'finish' } | { kind: 'revert'; revision: RevisionView } | null>(null)
  const history = useHistory<string>('')
  const { present: draftBody, set: setDraft, reset } = history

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

  const loadRevisions = useCallback(async () => {
    try {
      setRevisions((await listSectionRevisions(courseId, sectionId)).revisions)
    } catch {
      // 历史是旁路：加载失败只在弹层里体现为空，不打扰编辑。
    }
  }, [courseId, sectionId])

  const refresh = useCallback(
    (message?: string) => {
      setSelected(null)
      setReloadKey((key) => key + 1)
      if (message) setNotice({ tone: 'ok', text: message })
      void loadRevisions()
    },
    [loadRevisions],
  )

  useEffect(() => {
    if (!notice || notice.tone !== 'ok') return
    const timer = setTimeout(() => setNotice(null), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  const fail = useCallback(
    (err: unknown, fallback: string) =>
      setNotice({ tone: 'err', text: err instanceof ApiError ? err.message : fallback }),
    [],
  )

  const save = async () => {
    if (!content) return
    setSaving(true)
    setNotice(null)
    try {
      await saveSectionBody(courseId, sectionId, { body: draftBody, baseHash: content.bodyHash! })
      reset(draftBody)
      setSelected(null)
      setReloadKey((key) => key + 1)
      setNotice({ tone: 'ok', text: '已保存' })
      void loadRevisions()
    } catch (err) {
      fail(err, '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const revert = async (revision: RevisionView) => {
    setSaving(true)
    try {
      await revertSectionRevision(courseId, sectionId, revision.id)
      refresh(`已回退「${REVISION_LABEL[revision.kind]}」修订`)
    } catch (err) {
      fail(err, '回退失败')
    } finally {
      setSaving(false)
    }
  }

  const lastFigureReplace = revisions?.find((item) => item.kind === 'figure_replace') ?? null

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
              } catch (err) {
                fail(err, '段落位置已变化')
              }
            }}
            onCancel={() => setSelected(null)}
          />
        )
      },
    }
  }, [editing, content, selected, draftBody, setDraft, fail])

  const pendingRevision = confirm?.kind === 'revert' ? confirm.revision : null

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
          {history.undoCount > 0 ? <span className="ed-dirty">{history.undoCount} 处未保存</span> : null}
          <Button size="xs" disabled={history.undoCount === 0 || saving} onClick={() => void save()}>
            {saving ? '保存中…' : '保存'}
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => (history.undoCount > 0 ? setConfirm({ kind: 'finish' }) : setEditing(false))}
          >
            完成
          </Button>
        </>
      ) : (
        <Button size="xs" onClick={() => setEditing(true)}>
          编辑
        </Button>
      )}
      <Popover
        open={historyOpen}
        onOpenChange={(open) => {
          setHistoryOpen(open)
          if (open) void loadRevisions()
        }}
      >
        <PopoverTrigger asChild>
          <Button size="xs" variant="ghost">
            历史
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="rd-pop ed-history">
          <div className="rd-pop-head">
            <b>修订历史</b>
            <span className="meta">{revisions ? `${revisions.length} 条` : ''}</span>
          </div>
          {revisions === null ? (
            <p className="rd-pop-empty">加载中…</p>
          ) : revisions.length === 0 ? (
            <p className="rd-pop-empty">还没有修订记录。</p>
          ) : (
            <ul className="ed-revs">
              {revisions.map((item) => (
                <li key={item.id}>
                  <div className="ed-rev-head">
                    <b>{REVISION_LABEL[item.kind]}</b>
                    {item.structural ? <span className="tag gray">结构性</span> : null}
                    <span className="meta">
                      {item.actorName} · {when(item.createdAt)}
                    </span>
                  </div>
                  {item.note ? <p className="ed-rev-note">{item.note}</p> : null}
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={saving || history.undoCount > 0}
                    onClick={() => setConfirm({ kind: 'revert', revision: item })}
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
          if (lastFigureReplace) setConfirm({ kind: 'revert', revision: lastFigureReplace })
        }}
        onDone={refresh}
      />
    ) : undefined

  return (
    <>
      {notice ? (
        <Alert variant={notice.tone === 'err' ? 'destructive' : 'default'} className="mb-3.5">
          <AlertDescription>{notice.text}</AlertDescription>
        </Alert>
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
      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === 'finish' ? '放弃未保存的改动？' : '回退这笔修订？'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === 'finish'
                ? `有 ${history.undoCount} 处改动还没保存，退出编辑会丢掉它们。`
                : `正文、图示与 K 线清单会还原到这笔「${REVISION_LABEL[pendingRevision?.kind ?? 'body']}」之前的样子；回退本身也留痕，还能再回退。`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirm?.kind === 'finish') {
                  if (content?.body != null) reset(content.body)
                  setSelected(null)
                  setEditing(false)
                } else if (pendingRevision) {
                  void revert(pendingRevision)
                }
                setConfirm(null)
              }}
            >
              {confirm?.kind === 'finish' ? '放弃改动' : '回退'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
