'use client'

import { Button } from '@/components/ui/button'

import { useMemo, useState } from 'react'
import type { PlanSectionNodeView } from '@trend-suite/contracts'
import { buildOutlineTree, countOutlineLevels } from '@trend-suite/contracts'
import { Check, GripVertical, X } from 'lucide-react'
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
      className={`olcard lv${level}${low ? ' err' : ''}${isDragging ? ' dragging' : ''}`}
    >
      <span className="grip" {...attributes} {...listeners} title="拖拽排序" aria-label="拖拽排序">
        <GripVertical className="size-3.5" aria-hidden="true" />
      </span>
      <span className="gh">
        {level === 1 ? (
          <button
            type="button"
            className="caret"
            aria-label={isClosed ? '展开' : '折叠'}
            aria-expanded={!isClosed}
            onClick={() => onToggle(node.id)}
          />
        ) : null}
        {level === 1 ? '章' : '节'}
      </span>

      <span className="ttl">
        {renaming ? (
          <span className="oe-inline">
            <input
              value={renameTitle}
              maxLength={200}
              aria-label="新标题"
              onChange={(e) => setRenameTitle(e.target.value)}
            />
            <Button
              variant="ghost"
              size="icon-xs"
              title="保存"
              aria-label="保存"
              disabled={busy || renameTitle.trim().length === 0}
              onClick={() => {
                onRename(node.id, renameTitle.trim())
                setRenaming(false)
              }}
            >
              <Check className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              title="取消"
              aria-label="取消"
              onClick={() => setRenaming(false)}
            >
              <X className="size-3.5" />
            </Button>
          </span>
        ) : (
          <b>{node.title}</b>
        )}
        {level === 1 ? <span className="cnt">{lessonCount} 节</span> : null}
        {low ? <span className="low">证据不足</span> : null}
      </span>

      <span className="acts">
        {renaming !== true ? (
          <Button
            variant="link" size="sm"
            title="改名"
            aria-label="改名"
            disabled={busy}
            onClick={() => {
              setRenaming(true)
              setRenameTitle(node.title)
            }}
          >
            ✎
          </Button>
        ) : null}
        {level === 1 ? (
          <Button
            variant="link" size="sm"
            title="在这一章下加一节"
            aria-label="加一节"
            disabled={busy}
            onClick={() => {
              setAdding(adding ? false : true)
              setAddTitle('')
            }}
          >
            ＋
          </Button>
        ) : null}
        {!hasChildren ? (
          <Button
            variant="link" size="sm" className="text-destructive hover:text-destructive"
            title="删除"
            aria-label="删除"
            disabled={busy}
            onClick={() => onRemove(node.id)}
          >
            ✕
          </Button>
        ) : null}
      </span>

      {adding ? (
        <span className="oe-inline addrow">
          <input
            value={addTitle}
            maxLength={200}
            placeholder="新节标题"
            aria-label="新节标题"
            onChange={(e) => setAddTitle(e.target.value)}
          />
          <Button
            variant="ghost"
            size="icon-xs"
            title="保存"
            aria-label="保存"
            disabled={busy || addTitle.trim().length === 0}
            onClick={() => {
              onAdd(node.id, addTitle.trim())
              setAdding(false)
              setAddTitle('')
            }}
          >
            <Check className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            title="取消"
            aria-label="取消"
            onClick={() => setAdding(false)}
          >
            <X className="size-3.5" />
          </Button>
        </span>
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
    <div className="card" id="plan-outline">
      <div className="card-top">
        <b>课程大纲</b>
        <span className="meta">
          {counts.chapters} 章 · {counts.sections} 节
          {coverage
            ? ` · 素材覆盖 ${Math.round(coverage.ratio * 100)}%（${coverage.coveredPoints}/${coverage.totalPoints} 要点）`
            : ''}
        </span>
      </div>

      <DndContext sensors={sensors} collisionDetection={outlineCollision} onDragEnd={handleDragEnd}>
        <div className="ol">
          <SortableContext
            items={chapters.map((item) => item.chapter.id)}
            strategy={verticalListSortingStrategy}
          >
            {chapters.map((chapter) => {
              const chapterClosed = closed.includes(chapter.chapter.id)
              return (
                <div className="olchapter" key={chapter.chapter.id}>
                  {card(chapter.chapter, 1)}
                  {!chapterClosed && chapter.lessons.length > 0 ? (
                    <div className="olsections">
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
          {loose.length > 0 ? (
            <div className="olsections">
              {loose.map((lesson) => card(lesson, 2))}
            </div>
          ) : null}
          <div className="olcard ol-add">
            {addingChapter ? (
              <span className="oe-inline ol-add-form">
                <input
                  value={newChapterTitle}
                  maxLength={200}
                  placeholder="新章标题"
                  aria-label="新章标题"
                  autoFocus
                  onChange={(e) => setNewChapterTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !busy && newChapterTitle.trim().length > 0) {
                      onAdd(null, newChapterTitle.trim())
                      setAddingChapter(false)
                      setNewChapterTitle('')
                    } else if (e.key === 'Escape') {
                      setAddingChapter(false)
                      setNewChapterTitle('')
                    }
                  }}
                />
                <Button
                  variant="ghost"
                  size="icon-xs"
                  title="保存"
                  aria-label="保存"
                  disabled={busy || newChapterTitle.trim().length === 0}
                  onClick={() => {
                    onAdd(null, newChapterTitle.trim())
                    setAddingChapter(false)
                    setNewChapterTitle('')
                  }}
                >
                  <Check className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  title="取消"
                  aria-label="取消"
                  onClick={() => {
                    setAddingChapter(false)
                    setNewChapterTitle('')
                  }}
                >
                  <X className="size-3.5" />
                </Button>
              </span>
            ) : (
              <button
                type="button"
                className="ol-new-btn"
                disabled={busy}
                onClick={() => {
                  setAddingChapter(true)
                  setNewChapterTitle('')
                }}
              >
                ＋ 新增一章
              </button>
            )}
          </div>
        </div>
      </DndContext>
    </div>
  )
}