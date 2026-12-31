'use client'

import { useRef, useState } from 'react'
import { type DslBlock, type FigureView, type SectionContentView } from '@trend-suite/contracts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ConfirmDialog } from '@/components/kit/form-dialog'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { cn } from '@/lib/utils'
import { listCourseFigures, patchFigureBlock, uploadFigure } from '../../../api'
import { ACTIONS_CLASS, EMPTY_THUMB_CLASS, Fail, PANEL_CLASS, Section, THUMB_CLASS, TIP_CLASS } from './parts'

/** 图示块面板：素材库换图（跨节选图 = 复制进本节）、上传即替换、删图、回退上一次换图。 */

const FIGURE_KIND_LABEL: Record<FigureView['kind'], string> = {
  keyframe: '关键帧',
  diagram: '示意图',
  svg: '矢量图',
  generated: '装饰图',
  uploaded: '上传图',
}

const UPLOAD_MAX = 5 * 1024 * 1024
const CURRENT_THUMB_CLASS = 'h-[54px] w-[72px] shrink-0 rounded-[6px]'
const UPLOAD_ZONE_CLASS =
  'cursor-pointer rounded-[10px] border-[1.5px] border-dashed border-line px-3 py-3.5 text-center text-[12px] text-mut transition-[border-color,background-color,color] duration-[120ms] hover:border-pri hover:bg-pri-soft hover:text-pri-deep'

function FigureThumb({ figure, className }: { figure: FigureView; className?: string }) {
  if (figure.svg) return <span className={cn(THUMB_CLASS, className)} dangerouslySetInnerHTML={{ __html: figure.svg }} />
  if (figure.url) return <img src={figure.url} alt="" loading="lazy" className={cn(THUMB_CLASS, className)} />
  return <span className={cn(EMPTY_THUMB_CLASS, className)}>无图</span>
}

export function FigurePanel({
  courseId,
  content,
  block,
  canUndoReplace,
  onUndoReplace,
  onDone,
}: {
  courseId: string
  content: SectionContentView
  block: DslBlock
  canUndoReplace: boolean
  onUndoReplace: () => void
  onDone: (message?: string) => void
}) {
  const figureId = block.attrs.figureId ?? ''
  const current = content.figures.find((figure) => figure.id === figureId) ?? null
  const library = useAsyncResource(
    async () => (await listCourseFigures(courseId)).figures,
    [courseId],
    { errorMessage: '图示库加载失败' },
  )
  const action = usePendingAction()
  const [search, setSearch] = useState('')
  const [dragging, setDragging] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const working = action.pending

  const patch = (figure: { type: 'replace'; figureId: string } | { type: 'remove' }) =>
    patchFigureBlock(courseId, content.sectionId, { line: block.line, baseHash: content.bodyHash!, action: figure })

  const replace = (figure: FigureView) =>
    action.run(
      'replace',
      async () => {
        await patch({ type: 'replace', figureId: figure.id })
        return `已换图：「${figure.caption}」${figure.sectionId !== content.sectionId ? '（复制进本节）' : ''}`
      },
      { errorMessage: '换图失败', onSuccess: (message) => onDone(message) },
    )

  const upload = (file: File) => {
    if (file.size > UPLOAD_MAX) {
      action.setError('图片不能超过 5MB')
      return
    }
    void action.run(
      'upload',
      async () => {
        const uploaded = await uploadFigure(courseId, content.sectionId, file)
        await patch({ type: 'replace', figureId: uploaded.figure.id })
        return `已上传「${uploaded.figure.caption}」并替换本图`
      },
      { errorMessage: '上传失败', onSuccess: (message) => onDone(message) },
    )
  }

  const remove = () =>
    action.run(
      'remove',
      async () => {
        await patch({ type: 'remove' })
        return '已删除图示'
      },
      { errorMessage: '删除图示失败', onSuccess: (message) => onDone(message) },
    )

  const keyword = search.trim()
  const candidates = (library.data ?? [])
    .filter((figure) => figure.id !== figureId)
    .filter(
      (figure) =>
        !keyword || figure.caption.includes(keyword) || FIGURE_KIND_LABEL[figure.kind].includes(keyword),
    )
    .slice(0, 60)

  return (
    <div className={PANEL_CLASS}>
      <Section title="图示">
        {current ? (
          <div className="flex items-center gap-2.5">
            <FigureThumb figure={current} className={CURRENT_THUMB_CLASS} />
            <div>
              <b className="block text-[12.5px] text-ink">{current.caption}</b>
              <span className="text-[11.5px] text-mut">
                {FIGURE_KIND_LABEL[current.kind]} · 节 {current.sectionId}
              </span>
            </div>
          </div>
        ) : (
          <Fail text={`图示 ${figureId || '（无）'} 不在本节图示集内——从下方素材库或上传选一张替换。`} className="mx-0" />
        )}
      </Section>
      <Section title="上传替换">
        <div
          className={cn(UPLOAD_ZONE_CLASS, dragging && 'border-pri bg-pri-soft text-pri-deep')}
          role="button"
          tabIndex={0}
          onClick={() => fileInput.current?.click()}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') fileInput.current?.click()
          }}
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            const file = event.dataTransfer.files?.[0]
            if (file) upload(file)
          }}
        >
          拖入或点击上传 PNG / JPG / WEBP（≤5MB），上传后直接替换本图
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) upload(file)
              event.target.value = ''
            }}
          />
        </div>
      </Section>
      <Section title="素材库（全课程）">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="按图注 / 类型筛选"
          aria-label="筛选图示"
          className="h-7 text-xs"
        />
        {library.loading ? (
          <p className={TIP_CLASS}>加载中…</p>
        ) : library.error ? (
          <Fail text={library.error} className="mx-0" />
        ) : candidates.length === 0 ? (
          <p className={TIP_CLASS}>没有可选的图示。</p>
        ) : (
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {candidates.map((figure) => (
              <button
                key={figure.id}
                type="button"
                className="flex min-w-0 cursor-pointer flex-col gap-[3px] rounded-[8px] border border-line bg-bg p-1 text-left hover:not-disabled:border-pri disabled:cursor-wait disabled:opacity-50"
                disabled={working}
                title={`${figure.caption} · ${FIGURE_KIND_LABEL[figure.kind]} · 节 ${figure.sectionId}`}
                onClick={() => void replace(figure)}
              >
                <FigureThumb figure={figure} />
                <span className="truncate text-[11px] text-ink">{figure.caption}</span>
              </button>
            ))}
          </div>
        )}
      </Section>
      <div className={ACTIONS_CLASS}>
        {canUndoReplace ? (
          <Button size="xs" variant="outline" disabled={working} onClick={onUndoReplace}>
            回退上一次换图
          </Button>
        ) : null}
        <Button size="xs" variant="destructive" disabled={working} onClick={() => setConfirmDelete(true)}>
          删除本图
        </Button>
      </div>
      {action.error ? <Fail text={action.error} /> : null}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="删除这段图示？"
        description="正文里的图示块会移除（修订留痕，可从历史回退）；图片本身仍留在图示库。"
        confirmLabel={action.isPending('remove') ? '删除中…' : '删除'}
        destructive
        onConfirm={() => void remove().finally(() => setConfirmDelete(false))}
      />
    </div>
  )
}
