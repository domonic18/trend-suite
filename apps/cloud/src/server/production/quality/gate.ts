import 'server-only'
import { QUALITY_DIMENSION_LABEL, type SectionQuality } from '@trend-suite/contracts'
import type { FetchLike } from '@/server/llm/gateway'
import { promptText } from '@/server/prompts/catalog'
import * as repo from '../repo'
import { judgeSectionQuality } from './service'

/**
 * 质量门禁（arch/05 §7.1，教师端需求 T12）：submit_review 产物齐备硬校验全过之后、
 * 翻 complete 之前复核一节——软门禁，最多返工一轮，**绝不挂节**：
 * - 达标 → 放行（reviseRounds 记本轮之前已返工的轮数）；
 * - 首评不达标 → 落 reviseRounds=1，返回 REVIEW 软评审串（不计熔断）让 Agent 返工后重新提交；
 * - 返工后仍不达标 → 放行并标记 flagged=true，教师面「质量待改」，教师决定是否重产；
 * - 复核员出错 → 跳过复核照常放行，error 留痕（界面「未复核」）。
 */

export type QualityGateVerdict =
  | { kind: 'pass'; quality: SectionQuality }
  | { kind: 'revise'; quality: SectionQuality; review: string }
  | { kind: 'flagged'; quality: SectionQuality }
  | { kind: 'skipped'; reason: string }

/** 已返工轮数：只有上一轮判了返工（未达标、未标记）才算在途；放行或标记过的记录重新起算。 */
export function reviseRoundOf(previous: SectionQuality | null): number {
  return previous && !previous.passed && !previous.flagged ? previous.reviseRounds : 0
}

/** 喂回 Agent 的问题清单：按维度分数从低到高，最多 5 条，每条「位置：问题 → 建议」。 */
export function renderGateIssues(quality: SectionQuality): string {
  const sorted = [...quality.issues].sort(
    (a, b) => (quality.scores[a.dimension] ?? 0) - (quality.scores[b.dimension] ?? 0),
  )
  const shown = sorted.slice(0, 5)
  const lines = shown.map(
    (issue) =>
      `- [${QUALITY_DIMENSION_LABEL[issue.dimension]}] ${issue.location}：${issue.problem} → ${issue.suggestion}`,
  )
  if (sorted.length > shown.length) {
    lines.push(`（另有 ${sorted.length - shown.length} 条，按同样口径修正）`)
  }
  return lines.length > 0
    ? lines.join('\n')
    : '- 复核员没给出具体问题：对照系统提示词的教材文风规范，自查正文、图示与课件后重写最弱的一类产物'
}

export async function runQualityGate(
  courseId: string,
  sectionId: string,
  opts: { fetchImpl?: FetchLike } = {},
): Promise<QualityGateVerdict> {
  const section = await repo.findSection(courseId, sectionId)
  if (!section) return { kind: 'skipped', reason: '节不存在' }
  const round = reviseRoundOf(repo.qualityResultOf(section))
  const record = await judgeSectionQuality(section, opts)
  if (!record) return { kind: 'skipped', reason: '节内容不存在' }
  if (record.result === null) {
    await repo.saveSectionQuality(section.id, record)
    return { kind: 'skipped', reason: record.error ?? '复核员出错' }
  }
  if (record.result.passed) {
    const quality = { ...record.result, reviseRounds: round }
    await repo.saveSectionQuality(section.id, { result: quality, error: null })
    return { kind: 'pass', quality }
  }
  if (round === 0) {
    const quality = { ...record.result, flagged: false, reviseRounds: 1 }
    await repo.saveSectionQuality(section.id, { result: quality, error: null })
    return {
      kind: 'revise',
      quality,
      review: promptText('production.tool.qualityRevise', {
        mean: quality.mean,
        issues: renderGateIssues(quality),
      }),
    }
  }
  const quality = { ...record.result, flagged: true, reviseRounds: round }
  await repo.saveSectionQuality(section.id, { result: quality, error: null })
  return { kind: 'flagged', quality }
}
