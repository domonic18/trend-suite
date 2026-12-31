'use client'

import { cn } from '@/lib/utils'
import { useRouter } from 'next/navigation'
import type { CourseApprovalState, ReadinessGate } from '@trend-suite/contracts'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { StatusBadge, statusBadgeClass, type StatusTone } from '@/components/kit/status-badge'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { routes } from '@/lib/routes'
import { getCourseReadiness } from '../../api'

/**
 * 发布就绪度芯片（教师端需求 T15；arch/05 §12）：五道门禁按节聚合后的课程级结论
 * ——「✓ 可发布」/「N 项待办」/「制作中」+ 签批状态；点开看各节 ✓/✗ 与问题行号，
 * 点节直达整节预览。挂在整节预览页顶栏与制作台「课件」页签，refreshKey 变化即重取。
 */

const GATE_LABEL: Record<ReadinessGate, string> = {
  figure_unresolved: '图示引用',
  widget_unproven: '课件证明',
  clip_invalid: '片段窗',
  annotation_unresolved: '标注接地',
  replay_unproven: '回放定位',
  other: '其他校验',
}

const ISSUES_SHOWN = 4

const APPROVAL_LABEL: Record<CourseApprovalState, string> = {
  unsigned: '未签批',
  signed: '已签批',
  stale: '待重签',
}

const APPROVAL_TONE: Record<CourseApprovalState, StatusTone> = {
  unsigned: 'neutral',
  signed: 'success',
  stale: 'warn',
}

/** 芯片触发器：状态标签的底色 + 可点 affordance（描边只在悬停时出现）。 */
const TRIGGER_CLASS =
  'cursor-pointer border border-transparent transition-colors hover:border-[color-mix(in_srgb,currentColor_35%,var(--p-line))]'
const EMPTY_CLASS = 'px-3 py-3 leading-[1.7] text-mut'

export function useCourseReadiness(courseId: string, refreshKey?: string | number | null) {
  const resource = useAsyncResource(() => getCourseReadiness(courseId), [courseId, refreshKey], {
    errorMessage: '就绪度加载失败',
    // 刷新键一变就重取，但结论先留在原处——芯片不闪回「就绪度…」。
    keepPreviousData: true,
  })
  return { readiness: resource.data, error: resource.error, reload: resource.reload }
}

export function ReadinessChip({
  courseId,
  refreshKey,
  currentSectionId,
}: {
  courseId: string
  refreshKey?: string | number | null
  /** 当前预览的节：明细里高亮。 */
  currentSectionId?: string
}) {
  const router = useRouter()
  const { readiness, error } = useCourseReadiness(courseId, refreshKey)

  let tone: StatusTone = 'neutral'
  let text = '就绪度…'
  if (error) {
    tone = 'danger'
    text = '就绪度不可用'
  } else if (readiness) {
    if (readiness.ready) {
      tone = 'success'
      text = '✓ 可发布'
    } else if (readiness.todoCount > 0) {
      tone = 'warn'
      text = `${readiness.todoCount} 项待办`
    } else {
      text = '制作中'
    }
  }

  const failing = readiness?.sections.filter((section) => !section.ok) ?? []

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={statusBadgeClass(tone, TRIGGER_CLASS)}
          title={error ?? '发布就绪度：五道门禁与待办明细'}
          aria-label={`发布就绪度：${text}`}
        >
          {text}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 overflow-hidden p-0 text-[12.5px] text-ink">
        {error ? (
          <p className={EMPTY_CLASS}>{error}</p>
        ) : !readiness ? (
          <p className={EMPTY_CLASS}>就绪度加载中…</p>
        ) : (
          <>
            <div className="flex items-center gap-2 border-b border-line bg-soft px-3 py-2.5">
              <b>发布就绪度</b>
              <StatusBadge tone={APPROVAL_TONE[readiness.approval]} dot={false} className="ml-auto">
                {APPROVAL_LABEL[readiness.approval]}
              </StatusBadge>
            </div>
            <div className="flex flex-wrap gap-1.5 px-3 pt-2.5">
              {readiness.sections.length === 0
                ? null
                : (Object.keys(GATE_LABEL) as ReadinessGate[]).map((gate) => {
                    const ok = readiness.sections.every(
                      (section) => section.gates.find((item) => item.gate === gate)?.ok ?? true,
                    )
                    return (
                      <span
                        key={gate}
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[11.5px] whitespace-nowrap',
                          ok ? 'bg-success-soft text-success' : 'bg-danger-soft text-destructive',
                        )}
                      >
                        {ok ? '✓' : '✗'} {GATE_LABEL[gate]}
                      </span>
                    )
                  })}
            </div>
            {readiness.sections.length === 0 ? (
              <p className={EMPTY_CLASS}>还没有已生产的节，就绪度随制作完成逐节判定。</p>
            ) : failing.length === 0 ? (
              <p className={EMPTY_CLASS}>全部 {readiness.sections.length} 个已生产节通过五道门禁检查。</p>
            ) : (
              <ul className="max-h-[320px] overflow-y-auto px-1.5 py-2">
                {failing.map((section) => {
                  const issues = section.gates.flatMap((gate) => gate.issues)
                  const shown = issues.slice(0, ISSUES_SHOWN)
                  return (
                    <li
                      key={section.sectionId}
                      className={cn('rounded-lg', section.sectionId === currentSectionId && 'bg-pri-soft')}
                    >
                      <button
                        type="button"
                        className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent p-2 text-left text-inherit hover:bg-soft"
                        onClick={() => router.push(routes.workbench.preview(courseId, section.sectionId))}
                        title="打开整节预览"
                      >
                        <span className="font-semibold text-destructive">✗</span>
                        <span className="min-w-0 flex-1 truncate font-semibold">{section.title}</span>
                        <span className="text-[11.5px] whitespace-nowrap text-mut">节 {section.sectionId}</span>
                      </button>
                      <ul className="px-2 pb-2 pl-[26px] text-xs leading-[1.7] text-destructive">
                        {shown.map((issue, index) => (
                          <li key={index}>
                            {issue.line ? `L${issue.line} ` : ''}
                            {issue.message}
                          </li>
                        ))}
                        {issues.length > shown.length ? (
                          <li className="text-mut">另有 {issues.length - shown.length} 条，进本节查看</li>
                        ) : null}
                      </ul>
                    </li>
                  )
                })}
              </ul>
            )}
            {readiness.todoCount > 0 ? (
              <p className="border-t border-line px-3 py-2 text-mut">共 {readiness.todoCount} 项待办，点节直达修复。</p>
            ) : null}
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
