'use client'

import { ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  buildOutlineTree,
  humanizeSectionFailure,
  type OutlineNodeView,
  type ProductionSectionRow,
  type ProductionWorkspaceView,
} from '@trend-suite/contracts'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { StatusBadge } from '@/components/kit/status-badge'
import { QualityMark, qualityMarkOf } from './quality/QualityChip'

/**
 * 制作工作区「大纲」页签（arch/08 §6）：章 / 节两层树，叶子节行带制作状态与
 * 产物计数，点行切节；挂起的节在行下给「重试该节」。
 */

/** 列表头：与下方内容卡连成一块面板（只留上圆角、不带下边线）。 */
const BAR_CLASS =
  'flex items-center gap-2 rounded-t-xl border border-b-0 border-line bg-soft px-3.5 py-2.5 text-[12.5px] font-semibold text-ink'
/** 提示小字（说明 / 局部失败）。 */
const NOTE_CLASS = 'text-[11.5px] leading-[1.7] text-faint'

export function sectionStateOf(section: ProductionSectionRow): string {
  if (section.status === 'complete') return '已完成'
  if (section.runStatus === 'running') return '制作中'
  if (section.runStatus === 'suspended') return '挂起待人工'
  if (section.runStatus === 'pending' && section.runAttempts > 0) return '推进中'
  return '排队中'
}

/** 节行副标：产物计数一行（案例股 / 图示 / 课件 / 正文），零项不列。 */
export function sectionCountsText(section: ProductionSectionRow): string {
  const { counts } = section
  const parts: string[] = []
  if (counts.caseStocks > 0) parts.push(`案例股 ${counts.caseStocks}`)
  if (counts.figures > 0) parts.push(`图示 ${counts.figures}`)
  const widgets = counts.widgets + counts.replayWidgets
  if (widgets > 0) parts.push(`课件 ${widgets}`)
  if (counts.bodyChars > 0) parts.push(`正文 ${counts.bodyChars} 字`)
  return parts.length > 0 ? parts.join(' · ') : '待产'
}

/** 「大纲」页签：章 / 节两层树，叶子节行带制作状态与产物计数，点行切节。 */
export function OutlinePanel({
  workspace,
  currentId,
  onSelectSection,
  onRetry,
}: {
  workspace: ProductionWorkspaceView
  currentId: string | null
  onSelectSection: (sectionId: string) => void
  onRetry: (sectionId: string) => void
}) {
  const sections = workspace.sections
  const [closedNodes, setClosedNodes] = useState<string[]>([])

  // 大纲页签的树：sections 只有叶子节，章/节层级在 workspace.outline——
  // 按 parentId 归拢成树，脱离树上下文的章内序号才读得懂。
  const { chapters, loose } = useMemo(() => buildOutlineTree(workspace.outline), [workspace.outline])
  const sectionByNodeId = useMemo(() => new Map(sections.map((section) => [section.sectionId, section])), [sections])
  const outlineNodeIds = useMemo(() => new Set(workspace.outline.map((node) => node.id)), [workspace.outline])
  // 目录树覆盖不到的节（演示课直插的 '1-1' 式节号等）：树底下照常平铺，不丢行。
  const looseSections = useMemo(
    () => sections.filter((section) => !outlineNodeIds.has(section.sectionId)),
    [sections, outlineNodeIds],
  )
  const suspendedCount = sections.filter((section) => section.runStatus === 'suspended').length

  function toggleNode(id: string) {
    setClosedNodes((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  function branchStatsOf(lessons: OutlineNodeView[]): string {
    let complete = 0
    let total = 0
    for (const lesson of lessons) {
      const section = sectionByNodeId.get(lesson.id)
      if (!section) continue
      total += 1
      if (section.status === 'complete') complete += 1
    }
    return `${complete}/${total} 节完成`
  }

  function sectionRow(section: ProductionSectionRow) {
    const suspended = section.runStatus === 'suspended'
    const on = section.sectionId === currentId
    const mark = qualityMarkOf(section)
    return (
      <div key={section.sectionId}>
        <button
          type="button"
          className={cn(
            'block w-full cursor-pointer border-0 border-b border-line bg-transparent px-3.5 py-2.5 text-left hover:bg-soft',
            on && 'bg-pri-soft shadow-[inset_3px_0_0_var(--p-pri)]',
          )}
          aria-current={on ? 'true' : undefined}
          onClick={() => onSelectSection(section.sectionId)}
        >
          <span className="block">
            <b className="block text-[13px] leading-[1.5] text-ink">{section.title}</b>
            <small className="mt-0.5 block text-[11.5px] text-mut">
              {sectionStateOf(section)} · {sectionCountsText(section)}
              {mark ? (
                <>
                  {' · '}
                  <QualityMark section={section} className="h-[18px] px-1.5 align-middle text-[11px]" />
                </>
              ) : null}
            </small>
            {suspended && section.runLastError ? (
              <small className="mt-0.5 block text-[11.5px] text-destructive">
                {humanizeSectionFailure(section.runLastError)}
              </small>
            ) : null}
          </span>
        </button>
        {suspended ? (
          <div className="flex gap-2 border-b border-line px-3.5 pt-1.5 pb-2.5">
            <Button variant="link" size="sm" onClick={() => onRetry(section.sectionId)}>
              重试该节
            </Button>
          </div>
        ) : null}
      </div>
    )
  }

  /** 树上的课时行：有对应节就呈现制作状态，没有（微调后未重批的课时）亮「未进制作」。 */
  function lessonRow(lesson: OutlineNodeView) {
    const section = sectionByNodeId.get(lesson.id)
    return (
      <div className="ml-[60px]" key={lesson.id}>
        {section ? (
          sectionRow(section)
        ) : (
          <div className="block w-full border-b border-line px-3.5 py-2.5">
            <span className="block">
              <b className="block text-[13px] leading-[1.5] font-normal text-mut">{lesson.title}</b>
              <small className="mt-0.5 block text-[11.5px] text-mut">未进制作</small>
            </span>
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      <div className={BAR_CLASS}>
        大纲 <span className="flex-1" />
        <StatusBadge tone="neutral" dot={false}>
          {workspace.completed}/{workspace.total} 完成
        </StatusBadge>
      </div>
      {suspendedCount > 0 ? (
        <p className={cn(NOTE_CLASS, 'text-destructive')}>{suspendedCount} 节挂起待人工——在节行上重试。</p>
      ) : null}
      {chapters.map(({ chapter, lessons }) => {
        const chapterClosed = closedNodes.includes(chapter.id)
        return (
          <div className="border-t border-dashed border-line first:border-t-0" key={chapter.id}>
            <div className="flex items-center gap-2 border-b border-line bg-soft px-3 py-2">
              <button
                type="button"
                className="grid size-4 flex-none cursor-pointer place-items-center rounded text-current"
                aria-label={chapterClosed ? '展开' : '折叠'}
                aria-expanded={!chapterClosed}
                onClick={() => toggleNode(chapter.id)}
              >
                <ChevronRight
                  className={cn('size-3 transition-transform duration-150', !chapterClosed && 'rotate-90')}
                  aria-hidden="true"
                />
              </button>
              <span className="inline-flex h-[18px] min-w-[22px] flex-none items-center justify-center rounded-[5px] bg-pri-soft px-1 font-mono text-[10px] font-bold text-pri">
                章
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <b className="truncate text-[12.5px] leading-[1.45] font-bold text-ink">{chapter.title}</b>
                <small className="mt-px text-[11px] text-mut">{branchStatsOf(lessons)}</small>
              </span>
            </div>
            {!chapterClosed ? lessons.map(lessonRow) : null}
          </div>
        )
      })}
      {loose.map(lessonRow)}
      {looseSections.map(sectionRow)}
    </>
  )
}
