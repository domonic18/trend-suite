'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { CourseApprovalState, CourseReadiness, ReadinessGate } from '@trend-suite/contracts'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ApiError } from '@/features/lib/http'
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

const APPROVAL_TONE: Record<CourseApprovalState, string> = {
  unsigned: 'gray',
  signed: 'ok',
  stale: 'warn',
}

export function useCourseReadiness(courseId: string, refreshKey?: string | number | null) {
  const [readiness, setReadiness] = useState<CourseReadiness | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      const next = await getCourseReadiness(courseId)
      setReadiness(next)
      setError(null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '就绪度加载失败')
    }
  }, [courseId])
  useEffect(() => {
    void load()
  }, [load, refreshKey])
  return { readiness, error, reload: load }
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

  let tone = 'gray'
  let text = '就绪度…'
  if (error) {
    tone = 'draft'
    text = '就绪度不可用'
  } else if (readiness) {
    if (readiness.ready) {
      tone = 'ready'
      text = '✓ 可发布'
    } else if (readiness.todoCount > 0) {
      tone = 'draft'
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
          className={`tag ${tone} rd-chip`}
          title={error ?? '发布就绪度：五道门禁与待办明细'}
          aria-label={`发布就绪度：${text}`}
        >
          {text}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="rd-pop w-80 p-0">
        {error ? (
          <p className="rd-pop-empty">{error}</p>
        ) : !readiness ? (
          <p className="rd-pop-empty">就绪度加载中…</p>
        ) : (
          <>
            <div className="rd-pop-head">
              <b>发布就绪度</b>
              <span className={`tag ${APPROVAL_TONE[readiness.approval]}`}>
                {APPROVAL_LABEL[readiness.approval]}
              </span>
            </div>
            <div className="rd-gates">
              {readiness.sections.length === 0
                ? null
                : (Object.keys(GATE_LABEL) as ReadinessGate[]).map((gate) => {
                    const ok = readiness.sections.every(
                      (section) => section.gates.find((item) => item.gate === gate)?.ok ?? true,
                    )
                    return (
                      <span key={gate} className={`rd-gate ${ok ? 'ok' : 'bad'}`}>
                        {ok ? '✓' : '✗'} {GATE_LABEL[gate]}
                      </span>
                    )
                  })}
            </div>
            {readiness.sections.length === 0 ? (
              <p className="rd-pop-empty">还没有已生产的节，就绪度随制作完成逐节判定。</p>
            ) : failing.length === 0 ? (
              <p className="rd-pop-empty">全部 {readiness.sections.length} 个已生产节通过五道门禁检查。</p>
            ) : (
              <ul className="rd-secs">
                {failing.map((section) => {
                  const issues = section.gates.flatMap((gate) => gate.issues)
                  const shown = issues.slice(0, ISSUES_SHOWN)
                  return (
                    <li key={section.sectionId} className={section.sectionId === currentSectionId ? 'cur' : ''}>
                      <button
                        type="button"
                        className="rd-sec"
                        onClick={() => router.push(routes.workbench.preview(courseId, section.sectionId))}
                        title="打开整节预览"
                      >
                        <span className="rd-sec-mark bad">✗</span>
                        <span className="rd-sec-title">{section.title}</span>
                        <span className="rd-sec-id">节 {section.sectionId}</span>
                      </button>
                      <ul className="rd-issues">
                        {shown.map((issue, index) => (
                          <li key={index}>
                            {issue.line ? `L${issue.line} ` : ''}
                            {issue.message}
                          </li>
                        ))}
                        {issues.length > shown.length ? (
                          <li className="rd-more">另有 {issues.length - shown.length} 条，进本节查看</li>
                        ) : null}
                      </ul>
                    </li>
                  )
                })}
              </ul>
            )}
            {readiness.todoCount > 0 ? (
              <p className="rd-pop-foot">共 {readiness.todoCount} 项待办，点节直达修复。</p>
            ) : null}
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
