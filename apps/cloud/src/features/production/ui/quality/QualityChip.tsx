'use client'

import { cn } from '@/lib/utils'
import {
  QUALITY_DIMENSIONS,
  QUALITY_DIMENSION_LABEL,
  type ProductionSectionRow,
} from '@trend-suite/contracts'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { StatusBadge, statusBadgeClass, type StatusTone } from '@/components/kit/status-badge'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { reevaluateSectionQuality } from '../../api'

/**
 * 质量复核芯片（教师端需求 T12；arch/05 §7.1）：右栏节卡三态「未复核 / 达标 均分 /
 * 待改 均分」+ 返工中；点开看各维分数条（标量表版本——量表升维前复核的节只有当时版本的
 * 维度）、问题清单（位置 / 问题 / 建议）与本节教学设计；
 * 「复评」走评估端点——教师改完产物后重跑，覆盖上次结果。
 * 挂在制作台「课件」页签头部（可点开）；大纲节行用 QualityMark 只放标记不弹层。
 */

const UNSPECIFIED_LOCATION = '（未指明位置）'

/** 芯片触发器：状态标签的底色 + 可点 affordance（描边只在悬停时出现）。 */
const TRIGGER_CLASS =
  'cursor-pointer border border-transparent transition-colors hover:border-[color-mix(in_srgb,currentColor_35%,var(--p-line))]'
/** 弹层头：标题 + 右侧状态标。 */
const HEAD_CLASS = 'flex items-center gap-2 border-b border-line bg-soft px-3 py-2.5'
const EMPTY_CLASS = 'px-3 py-3 leading-[1.7] text-mut'
const META_CLASS = 'px-3 pt-1 pb-2 text-[11.5px] text-mut'
const FOOT_CLASS = 'border-t border-line px-3 py-2 leading-[1.6] text-mut'

/** 节行的质量标记：没进过制作的节不显示；null 记录（未复核或复核员出错）同为「未复核」。 */
export function qualityMarkOf(section: ProductionSectionRow): { tone: StatusTone; text: string } | null {
  const result = section.quality
  if (result) {
    if (result.flagged) return { tone: 'warn', text: `待改 ${result.mean.toFixed(1)}` }
    if (result.passed) return { tone: 'success', text: `达标 ${result.mean.toFixed(1)}` }
    return { tone: 'info', text: '返工中' }
  }
  return section.status === 'complete' ? { tone: 'neutral', text: '未复核' } : null
}

export function QualityMark({
  section,
  className,
}: {
  section: ProductionSectionRow
  className?: string | undefined
}) {
  const mark = qualityMarkOf(section)
  if (!mark) return null
  return (
    <StatusBadge tone={mark.tone} dot={false} className={className}>
      {mark.text}
    </StatusBadge>
  )
}

export function QualityChip({
  courseId,
  section,
  onEvaluated,
}: {
  courseId: string
  section: ProductionSectionRow
  /** 复评落库后让看板重取（节行 quality 随之刷新）。 */
  onEvaluated?: (() => void) | undefined
}) {
  const action = usePendingAction()
  const mark = qualityMarkOf(section)
  const result = section.quality
  const design = section.design

  function runEvaluate() {
    void action.run('evaluate', () => reevaluateSectionQuality(courseId, section.sectionId), {
      errorMessage: '复核请求失败',
      onSuccess: () => onEvaluated?.(),
    })
  }

  if (!mark) return null
  const canEvaluate = section.bodyStatus === 'draft' && section.runStatus !== 'running'

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={statusBadgeClass(mark.tone, TRIGGER_CLASS)}
          title="质量复核：各维分数、问题清单与本节教学设计"
          aria-label={`质量复核：${mark.text}`}
        >
          {mark.text}
        </button>
      </PopoverTrigger>
      {/* 教学设计展开后可能高过视口：按 Radix 算出的可用高度限高、内部滚动，复评按钮始终够得着 */}
      <PopoverContent
        align="end"
        className="max-h-[var(--radix-popover-content-available-height,calc(100vh-2rem))] w-80 overflow-y-auto p-0 text-[12.5px] text-ink"
      >
        <div className={HEAD_CLASS}>
          <b>质量复核</b>
          <StatusBadge tone={mark.tone} dot={false} className="ml-auto">
            {mark.text}
          </StatusBadge>
        </div>
        {!result ? (
          <p className={EMPTY_CLASS}>本节未复核——节完成时自动复核，也可以现在手动复核。</p>
        ) : (
          <>
            <ul className="grid gap-1.5 px-3 pt-2.5 pb-1">
              {QUALITY_DIMENSIONS.filter((dim) => result.scores[dim] !== undefined).map((dim) => (
                <li key={dim} className="grid grid-cols-[9em_1fr_1.2em] items-center gap-2">
                  <span className="text-[11.5px] whitespace-nowrap text-mut">{QUALITY_DIMENSION_LABEL[dim]}</span>
                  <span className="block h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
                    <i
                      className={cn('block h-full rounded-full bg-success', result.scores[dim]! < 3 && 'bg-warn')}
                      style={{ width: `${result.scores[dim]! * 20}%` }}
                    />
                  </span>
                  <span className="text-right tabular-nums">{result.scores[dim]}</span>
                </li>
              ))}
            </ul>
            <p className={META_CLASS}>
              量表 v{result.rubricVersion} · 均分 {result.mean.toFixed(1)} / 5 · 放行线：各维 ≥ 3 且均分 ≥ 3.5
              {result.reviseRounds > 0 ? ` · 已返工 ${result.reviseRounds} 轮` : ''}
            </p>
            {result.issues.length > 0 ? (
              <ul className="grid max-h-[260px] gap-2 overflow-y-auto px-3 pb-2">
                {result.issues.map((issue, index) => (
                  <li key={index} className="border-t border-line pt-2 leading-[1.6]">
                    <div>
                      <b className="mr-1.5 text-[11.5px] text-pri-deep">{QUALITY_DIMENSION_LABEL[issue.dimension]}</b>
                      {issue.location !== UNSPECIFIED_LOCATION ? (
                        <span className="text-[11.5px] text-mut">{issue.location}</span>
                      ) : null}
                    </div>
                    <p className="mt-0.5">{issue.problem}</p>
                    <p className="mt-0.5 text-mut">建议：{issue.suggestion}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={EMPTY_CLASS}>复核员没有报出问题。</p>
            )}
            {result.flagged ? (
              <p className={FOOT_CLASS}>返工后仍未达标，已放行并标记「质量待改」——是否重产由你决定。</p>
            ) : null}
          </>
        )}
        {design ? (
          <details className="border-t border-line px-3 py-2">
            <summary className="cursor-pointer text-xs text-mut">本节教学设计</summary>
            <b className="mt-2 block text-xs">教学目标</b>
            <ul className="mt-0.5 pl-[18px] leading-[1.7]">
              {design.objectives.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <b className="mt-2 block text-xs">学员带走的判断</b>
            <ul className="mt-0.5 pl-[18px] leading-[1.7]">
              {design.takeaways.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <b className="mt-2 block text-xs">讲授顺序</b>
            <ol className="mt-0.5 pl-[18px] leading-[1.7]">
              {design.flow.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ol>
            <p className="pt-1.5 text-[11.5px] text-mut">
              图示计划 {design.figures.length} 张 · 课件计划 {design.interactives.length} 个
            </p>
          </details>
        ) : null}
        {action.error ? <p className={cn(FOOT_CLASS, 'text-destructive')}>{action.error}</p> : null}
        <div className={cn(FOOT_CLASS, 'flex justify-end')}>
          <Button variant="outline" size="sm" onClick={runEvaluate} disabled={!canEvaluate || action.pending}>
            {action.pending ? '复核中…' : '复评'}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
