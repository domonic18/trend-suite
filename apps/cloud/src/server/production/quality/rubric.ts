import type { QualityDimension } from '@trend-suite/contracts'

/**
 * 质量复核量表（arch/05 §7.1）：六维各 1–5 分，放行 = 各维 ≥ 3 且均分 ≥ 3.5。
 * 量表文本在 production.yaml 的 quality.*；文本或阈值一变就递增 RUBRIC_VERSION——
 * 分数只在同版本内可比，基线与对照必须同版本。
 */

/**
 * v8：加第 6 维 presentation（富内容呈现）——harness 打薄后「好不好看」不再由硬限
 * （控件 ≤2 / 主图 1 / ≤300 行）卡，改由量表软门禁承接；快照说明补 `:::lab key=` 是
 * 互动实验的内联位（快照对互动实验只给标题与正文文本摘录，按 `:::lab` 行的位置与
 * 数量判内联是否得当，不因「课件没在正文出现」扣分）；
 * v7：快照说明与量表评审纪律补接地口径——案例股窗口内的行情事实（判断点日期、K 线结构、
 * 高低点）以行情数据为准、不按「未见于素材」计（v6 实案：4 处回放判断点日期被报「未见于素材」），
 * 正文标注「本节操作化定义」的判据不按编造计（与素材口径冲突仍照报）；
 * v6：快照说明补课件呈现口径——选择题 / 识图题选项由学员端按课件 id 确定性乱序呈现
 * （逐项解释同序，不按声明位置判「答案在首位」类泄露），kline-annotator 的 annotations
 * 在学员画线完成或看标准答案后才显示（v5 实案：对照课 16 道选择题正确项全在首位
 * a9/b7/c0/d0、标注列表作答前直出被 critic 连续点名）；
 * v5：快照说明纠正——只有 :::replay 在正文内联，其余课件由学员端列在正文之后，不把「课件未在正文引用」当缺陷
 * （v4 实案：快照头写着不存在的 :::widget 容器，critic 据此把整批课件判成「没有入口」压互动分）；
 * v4：快照的引用单元改为正文锚 ∪ 图示 ∪ 课件的并集、每个单元教学要点 + 转写摘录都给，
 * 量表补接地评判纪律（年份照素材、限定词不升级、实盘案例冲突要标注）与互动「不泄露答案、错项有解释」；
 * v3：system 加思考纪律（推理模型思考与正文共用输出上限，不约束就烧满截断）；v2：量表定稿。
 */
export const RUBRIC_VERSION = 8
export const QUALITY_MIN_DIMENSION = 3
export const QUALITY_MIN_MEAN = 3.5

export type QualityScores = Record<QualityDimension, number>

/** 六维均分，保留一位小数（3.5 的放行线在四舍五入后判）。 */
export function meanOf(scores: QualityScores): number {
  const dims = Object.keys(scores) as QualityDimension[]
  const total = dims.reduce((sum, dim) => sum + scores[dim], 0)
  return Math.round((total / dims.length) * 10) / 10
}

export function passedOf(scores: QualityScores): boolean {
  const dims = Object.keys(scores) as QualityDimension[]
  return meanOf(scores) >= QUALITY_MIN_MEAN && dims.every((dim) => scores[dim] >= QUALITY_MIN_DIMENSION)
}
