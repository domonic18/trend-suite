import type { QualityDimension } from '@trend-suite/contracts'

/**
 * 质量复核量表（arch/05 §7.1）：五维各 1–5 分，放行 = 各维 ≥ 3 且均分 ≥ 3.5。
 * 量表文本在 production.yaml 的 quality.*；文本或阈值一变就递增 RUBRIC_VERSION——
 * 分数只在同版本内可比，基线与对照必须同版本。
 */

/** v3：system 加思考纪律（推理模型思考与正文共用输出上限，不约束就烧满截断）；v2：量表定稿。 */
export const RUBRIC_VERSION = 3
export const QUALITY_MIN_DIMENSION = 3
export const QUALITY_MIN_MEAN = 3.5

export type QualityScores = Record<QualityDimension, number>

/** 五维均分，保留一位小数（3.5 的放行线在四舍五入后判）。 */
export function meanOf(scores: QualityScores): number {
  const dims = Object.keys(scores) as QualityDimension[]
  const total = dims.reduce((sum, dim) => sum + scores[dim], 0)
  return Math.round((total / dims.length) * 10) / 10
}

export function passedOf(scores: QualityScores): boolean {
  const dims = Object.keys(scores) as QualityDimension[]
  return meanOf(scores) >= QUALITY_MIN_MEAN && dims.every((dim) => scores[dim] >= QUALITY_MIN_DIMENSION)
}
