'use client'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import { useMemo, useState } from 'react'
import type { PlanSectionNodeView } from '@trend-suite/contracts'
import { buildOutlineTree, countOutlineLevels } from '@trend-suite/contracts'
import { Check, ChevronRight, GripVertical, Pencil, Plus, X } from 'lucide-react'
import {
  DndContext,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { descendantLessonCounts, dragMoveRequest } from './outlineGroup'

/**
 * 课程大纲（唯一载体）：一棵树就是大纲本体。
 *
 * 行即节点——章 / 节两层，章可折叠并显示节数，仅证据不足节点标红提醒；
 * 改名 / 删除 / 加节点都是行内编辑，挪位走拖拽（同层重排 / 跨章换挂靠，非法落点回弹）。
 */

/** 行内编辑条：输入框 + 保存 / 取消。 */
function InlineEdit({
  value,
  onChange,
  placeholder,
  label,
  autoFocus,
  disabled,
  onSave,
  onCancel,
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  label: string
  autoFocus?: boolean
  disabled: boolean
  onSave: () => void
  onCancel: () => void
  className?: string
}) {
  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <Input
        className="h-7 w-[140px]"
        value={value}
        maxLength={200}
        placeholder={placeholder}
        aria-label={label}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !disabled) onSave()
          else if (e.key === 'Escape') onCancel()
        }}
      />
      <Button variant="ghost" size="icon-xs" title="保存" aria-label="保存" disabled={disabled} onClick={onSave}>
        <Check className="size-3.5" />
      </Button>
      <Button variant="ghost" size="icon-xs" title="取消" aria-label="取消" onClick={onCancel}>
        <X className="size-3.5" />
      </Button>
    </span>
  )
}

function OutlineCard({
  node,
  level,
  lessonCount,
  isClosed,
  hasChildren,
  busy,
  onRename,
  onRemove,
  onAdd,
  onToggle,
}: {
  node: PlanSectionNodeView
  level: 1 | 2
  lessonCount: number
  isClosed: boolean
  hasChildren: boolean
  busy: boolean
  onRename: (nodeId: string, title: string) => void
  onRemove: (nodeId: string) => void
  onAdd: (parentId: string, title: string) => void
  onToggle: (nodeId: string) => void
}) {
  const [renaming, setRenaming] = useState(false)
  const [renameTitle, setRenameTitle] = useState('')
  const [adding, setAdding] = useState(false)
  const [addTitle, setAddTitle] = useState('')

  const low = node.matchStatus === 'low_match'
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: node.id,
  })

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'group mb-1.5 grid grid-cols-[18px_44px_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 rounded-lg border border-line bg-bg px-2.5 py-2 text-[12.5px] hover:border-mut',
        level === 1 && 'border-mut bg-soft',
        level === 2 && 'bg-transparent',
        low && 'border-destructive bg-danger-soft hover:border-destructive',
        isDragging && 'z-[5] border-pri opacity-50',
      )}
    >
      <span
        className={cn(
          'inline-flex h-5 w-[18px] cursor-grab touch-none items-center justify-center rounded-[5px] text-mut hover:bg-soft hover:text-ink',
          isDragging && 'cursor-grabbing',
        )}
        {...attributes}
        {...listeners}
        title="拖拽排序"
        aria-label="拖拽排序"
      >
        <GripVertical className="size-3.5" aria-hidden="true" />
      </span>
      <span
        className={cn(
          'inline-flex h-[18px] min-w-[22px] items-center justify-center gap-[3px] rounded-[5px] px-1 font-mono text-[10px] font-bold',
          level === 1 ? 'bg-pri-soft text-pri' : 'border border-line bg-bg text-mut',
        )}
      >
        {level === 1 ? (
          <button
            type="button"
            className="grid size-4 place-items-center rounded text-current"
            aria-label={isClosed ? '展开' : '折叠'}
            aria-expanded={!isClosed}
            onClick={() => onToggle(node.id)}
          >
            <ChevronRight
              className={cn('size-3 transition-transform duration-150', !isClosed && 'rotate-90')}
              aria-hidden="true"
            />
          </button>
        ) : null}
        {level === 1 ? '章' : '节'}
      </span>

      <span className="flex min-w-0 flex-wrap items-baseline gap-2">
        {renaming ? (
          <InlineEdit
            value={renameTitle}
            onChange={setRenameTitle}
            label="新标题"
            disabled={busy || renameTitle.trim().length === 0}
            onSave={() => {
              onRename(node.id, renameTitle.trim())
              setRenaming(false)
            }}
            onCancel={() => setRenaming(false)}
          />
        ) : (
          <b className="font-semibold">{node.title}</b>
        )}
        {level === 1 ? <span className="text-[11.5px] text-mut">{lessonCount} 节</span> : null}
        {low ? (
          <span className="inline-flex items-center rounded-full border border-[color-mix(in_srgb,var(--p-err)_40%,var(--p-line))] bg-bg px-1.5 py-px text-[11px] font-semibold text-destructive">
            证据不足
          </span>
        ) : null}
      </span>

      {/* 行操作：悬停 / 聚焦 / 触屏 / 窄屏常显（不依赖悬停） */}
      <span className="flex justify-end gap-px opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100 [@media(hover:none)_and_(pointer:coarse)]:opacity-100">
        {renaming !== true ? (
          <Button
            variant="ghost"
            size="icon-xs"
            className="max-md:min-h-8"
            title="改名"
            aria-label="改名"
            disabled={busy}
            onClick={() => {
              setRenaming(true)
              setRenameTitle(node.title)
            }}
          >
            <Pencil className="size-3.5" />
          </Button>
        ) : null}
        {level === 1 ? (
          <Button
            variant="ghost"
            size="icon-xs"
            className="max-md:min-h-8"
            title="在这一章下加一节"
            aria-label="加一节"
            disabled={busy}
            onClick={() => {
              setAdding(adding ? false : true)
              setAddTitle('')
            }}
          >
            <Plus className="size-3.5" />
          </Button>
        ) : null}
        {!hasChildren ? (
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-destructive hover:text-destructive max-md:min-h-8"
            title="删除"
            aria-label="删除"
            disabled={busy}
            onClick={() => onRemove(node.id)}
          >
            <X className="size-3.5" />
          </Button>
        ) : null}
      </span>

      {adding ? (
        <InlineEdit
          className="col-start-2 col-end-5"
          value={addTitle}
          onChange={setAddTitle}
          placeholder="新节标题"
          label="新节标题"
          disabled={busy || addTitle.trim().length === 0}
          onSave={() => {
            onAdd(node.id, addTitle.trim())
            setAdding(false)
            setAddTitle('')
          }}
          onCancel={() => setAdding(false)}
        />
      ) : null}
    </div>
  )
}

// 节卡右缩进使中心 X 偏右，先按指针命中再回退 closestCenter，避免拖章过中线误吸附下方节卡。
const outlineCollision: CollisionDetection = (args) => {
  const hits = pointerWithin(args)
  return hits.length > 0 ? hits : closestCenter(args)
}

export function OutlineTree({
  nodes,
  coverage = null,
  onRename,
  onRemove,
  onAdd,
  onMove,
  busy,
}: {
  nodes: PlanSectionNodeView[]
  /** 素材覆盖率：目录覆盖了素材里多少条教学要点。 */
  coverage?: { coveredPoints: number; totalPoints: number; ratio: number } | null
  onRename: (nodeId: string, title: string) => void
  onRemove: (nodeId: string) => void
  /** 加节点：父节点为空 = 顶级章，父为章 = 节。 */
  onAdd: (parentId: string | null, title: string) => void
  /** 移动节点：拖拽落点映射成 move_node 微调（newParentId + position）。 */
  onMove: (nodeId: string, newParentId: string | null, position: number) => void
  busy: boolean
}) {
  const [closed, setClosed] = useState<string[]>([])
  const [addingChapter, setAddingChapter] = useState(false)
  const [newChapterTitle, setNewChapterTitle] = useState('')

  const counts = countOutlineLevels(nodes)
  const { chapters, loose } = useMemo(() => buildOutlineTree(nodes), [nodes])
  const childIds = useMemo(
    () => new Set(nodes.map((node) => node.parentId).filter((id): id is string => !!id)),
    [nodes],
  )
  const lessonCounts = useMemo(() => descendantLessonCounts(nodes), [nodes])

  // grip 上轻微位移不触发拖拽（避免与折叠/行内点击打架），按下挪 4px 才算拖。
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))

  function toggleClosed(id: string) {
    setClosed((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const request = dragMoveRequest(String(active.id), String(over.id), nodes)
    if (request) onMove(request.nodeId, request.newParentId, request.position)
  }

  const card = (node: PlanSectionNodeView, level: 1 | 2) => (
    <OutlineCard
      key={node.id}
      node={node}
      level={level}
      lessonCount={lessonCounts.get(node.id) ?? 0}
      isClosed={closed.includes(node.id)}
      hasChildren={childIds.has(node.id)}
      busy={busy}
      onRename={onRename}
      onRemove={onRemove}
      onAdd={onAdd}
      onToggle={toggleClosed}
    />
  )

  return (
    <div className="flex min-h-[132px] flex-col gap-2.5 rounded-xl border border-line bg-bg p-4" id="plan-outline">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <b className="whitespace-nowrap text-[14.5px]">课程大纲</b>
        <span className="min-w-0 text-xs leading-[1.7] text-mut">
          {counts.chapters} 章 · {counts.sections} 节
          {coverage
            ? ` · 素材覆盖 ${Math.round(coverage.ratio * 100)}%（${coverage.coveredPoints}/${coverage.totalPoints} 要点）`
            : ''}
        </span>
      </div>

      <DndContext sensors={sensors} collisionDetection={outlineCollision} onDragEnd={handleDragEnd}>
        <div className="flex flex-col">
          <SortableContext
            items={chapters.map((item) => item.chapter.id)}
            strategy={verticalListSortingStrategy}
          >
            {chapters.map((chapter, index) => {
              const chapterClosed = closed.includes(chapter.chapter.id)
              return (
                <div className={cn('flex flex-col', index > 0 && 'mt-2')} key={chapter.chapter.id}>
                  {card(chapter.chapter, 1)}
                  {!chapterClosed && chapter.lessons.length > 0 ? (
                    <div className="ml-6 flex flex-col">
                      <SortableContext
                        items={chapter.lessons.map((lesson) => lesson.id)}
                        strategy={verticalListSortingStrategy}
                      >
                        {chapter.lessons.map((lesson) => card(lesson, 2))}
                      </SortableContext>
                    </div>
                  ) : null}
                </div>
              )
            })}
          </SortableContext>
          {loose.length > 0 ? <div className="ml-6 flex flex-col">{loose.map((lesson) => card(lesson, 2))}</div> : null}
          <div className="mt-1 flex items-center rounded-lg border border-dashed border-line bg-transparent px-2.5 py-1 hover:border-pri">
            {addingChapter ? (
              <InlineEdit
                className="flex-1 [&_input]:min-w-[160px] [&_input]:flex-1"
                value={newChapterTitle}
                onChange={setNewChapterTitle}
                placeholder="新章标题"
                label="新章标题"
                autoFocus
                disabled={busy || newChapterTitle.trim().length === 0}
                onSave={() => {
                  onAdd(null, newChapterTitle.trim())
                  setAddingChapter(false)
                  setNewChapterTitle('')
                }}
                onCancel={() => {
                  setAddingChapter(false)
                  setNewChapterTitle('')
                }}
              />
            ) : (
              <button
                type="button"
                className="flex w-full cursor-pointer items-center gap-1 bg-transparent px-0.5 py-1 text-left text-mut hover:text-pri disabled:cursor-not-allowed disabled:opacity-50"
                disabled={busy}
                onClick={() => {
                  setAddingChapter(true)
                  setNewChapterTitle('')
                }}
              >
                <Plus className="size-3.5" aria-hidden="true" /> 新增一章
              </button>
            )}
          </div>
        </div>
      </DndContext>
    </div>
  )
}
