'use client'

import { useState } from 'react'
import {
  QUALITY_DIMENSIONS,
  QUALITY_DIMENSION_LABEL,
  type ProductionSectionRow,
} from '@trend-suite/contracts'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/features/lib/http'
import { reevaluateSectionQuality } from '../../api'

/**
 * 质量复核芯片（教师端需求 T12；arch/05 §7.1）：右栏节卡三态「未复核 / 达标 均分 /
 * 待改 均分」+ 返工中；点开看各维分数条（标量表版本——量表升维前复核的节只有当时版本的
 * 维度）、问题清单（位置 / 问题 / 建议）与本节教学设计；
 * 「复评」走评估端点——教师改完产物后重跑，覆盖上次结果。
 * 挂在制作台「课件」页签头部（可点开）；大纲节行用 QualityMark 只放标记不弹层。
 */

const UNSPECIFIED_LOCATION = '（未指明位置）'

/** 节行的质量标记：没进过制作的节不显示；null 记录（未复核或复核员出错）同为「未复核」。 */
export function qualityMarkOf(section: ProductionSectionRow): { tone: string; text: string } | null {
  const result = section.quality
  if (result) {
    if (result.flagged) return { tone: 'draft', text: `待改 ${result.mean.toFixed(1)}` }
    if (result.passed) return { tone: 'ready', text: `达标 ${result.mean.toFixed(1)}` }
    return { tone: 'processing', text: '返工中' }
  }
  return section.status === 'complete' ? { tone: 'gray', text: '未复核' } : null
}

export function QualityMark({ section }: { section: ProductionSectionRow }) {
  const mark = qualityMarkOf(section)
  if (!mark) return null
  return <span className={`tag ${mark.tone}`}>{mark.text}</span>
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
  const [evaluating, setEvaluating] = useState(false)
  const [evalError, setEvalError] = useState<string | null>(null)
  const mark = qualityMarkOf(section)
  const result = section.quality
  const design = section.design

  async function runEvaluate() {
    setEvaluating(true)
    setEvalError(null)
    try {
      await reevaluateSectionQuality(courseId, section.sectionId)
      onEvaluated?.()
    } catch (err) {
      setEvalError(err instanceof ApiError ? err.message : '复核请求失败')
    } finally {
      setEvaluating(false)
    }
  }

  if (!mark) return null
  const canEvaluate = section.bodyStatus === 'draft' && section.runStatus !== 'running'

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`tag ${mark.tone} qc-chip`}
          title="质量复核：各维分数、问题清单与本节教学设计"
          aria-label={`质量复核：${mark.text}`}
        >
          {mark.text}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="qc-pop w-80 p-0">
        <div className="qc-pop-head">
          <b>质量复核</b>
          <span className={`tag ${mark.tone}`}>{mark.text}</span>
        </div>
        {!result ? (
          <p className="qc-pop-empty">本节未复核——节完成时自动复核，也可以现在手动复核。</p>
        ) : (
          <>
            <ul className="qc-dims">
              {QUALITY_DIMENSIONS.filter((dim) => result.scores[dim] !== undefined).map((dim) => (
                <li key={dim}>
                  <span className="qc-dim-label">{QUALITY_DIMENSION_LABEL[dim]}</span>
                  <span className="qc-bar" aria-hidden="true">
                    <i className={result.scores[dim]! < 3 ? 'low' : ''} style={{ width: `${result.scores[dim]! * 20}%` }} />
                  </span>
                  <span className="qc-dim-score">{result.scores[dim]}</span>
                </li>
              ))}
            </ul>
            <p className="qc-meta">
              量表 v{result.rubricVersion} · 均分 {result.mean.toFixed(1)} / 5 · 放行线：各维 ≥ 3 且均分 ≥ 3.5
              {result.reviseRounds > 0 ? ` · 已返工 ${result.reviseRounds} 轮` : ''}
            </p>
            {result.issues.length > 0 ? (
              <ul className="qc-issues">
                {result.issues.map((issue, index) => (
                  <li key={index}>
                    <div>
                      <b>{QUALITY_DIMENSION_LABEL[issue.dimension]}</b>
                      {issue.location !== UNSPECIFIED_LOCATION ? <span className="qc-loc">{issue.location}</span> : null}
                    </div>
                    <p>{issue.problem}</p>
                    <p className="qc-suggest">建议：{issue.suggestion}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="qc-pop-empty">复核员没有报出问题。</p>
            )}
            {result.flagged ? (
              <p className="qc-pop-foot">返工后仍未达标，已放行并标记「质量待改」——是否重产由你决定。</p>
            ) : null}
          </>
        )}
        {design ? (
          <details className="qc-design">
            <summary>本节教学设计</summary>
            <b>教学目标</b>
            <ul>
              {design.objectives.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <b>学员带走的判断</b>
            <ul>
              {design.takeaways.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <b>讲授顺序</b>
            <ol>
              {design.flow.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ol>
            <p className="qc-meta">
              图示计划 {design.figures.length} 张 · 课件计划 {design.interactives.length} 个
            </p>
          </details>
        ) : null}
        {evalError ? <p className="qc-pop-foot qc-err">{evalError}</p> : null}
        <div className="qc-pop-foot qc-actions">
          <Button variant="outline" size="sm" onClick={runEvaluate} disabled={!canEvaluate || evaluating}>
            {evaluating ? '复核中…' : '复评'}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
