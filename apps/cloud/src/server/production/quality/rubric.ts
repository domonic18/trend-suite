import type { QualityDimension } from '@trend-suite/contracts'

/**
 * 质量复核量表（arch/05 §7.1）：五维各 1–5 分，放行 = 各维 ≥ 3 且均分 ≥ 3.5。
 * 量表文本在 production.yaml 的 quality.*；文本或阈值一变就递增 RUBRIC_VERSION——
 * 分数只在同版本内可比，基线与对照必须同版本。
 */

/**
 * v5：快照说明纠正——只有 :::replay 在正文内联，其余课件由学员端列在正文之后，不把「课件未在正文引用」当缺陷
 * （v4 实案：快照头写着不存在的 :::widget 容器，critic 据此把整批课件判成「没有入口」压互动分）；
 * v4：快照的引用单元改为正文锚 ∪ 图示 ∪ 课件的并集、每个单元教学要点 + 转写摘录都给，
 * 量表补接地评判纪律（年份照素材、限定词不升级、实盘案例冲突要标注）与互动「不泄露答案、错项有解释」；
 * v3：system 加思考纪律（推理模型思考与正文共用输出上限，不约束就烧满截断）；v2：量表定稿。
 */
export const RUBRIC_VERSION = 5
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
