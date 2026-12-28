import { z } from 'zod'

/**
 * 课件质量复核（教师端需求 T12 / arch/05 §7.1）：复核员按六维量表给一节打分。
 * 硬门禁守「对不对」（接地校验 + 产物齐备），质量复核守「好不好」——软门禁：
 * 不过最多返工一轮，绝不挂节。分数只在同一 RUBRIC_VERSION 内可比。
 */

export const QUALITY_DIMENSIONS = ['prose', 'teaching', 'figures', 'interactives', 'grounding', 'presentation'] as const
export type QualityDimension = (typeof QUALITY_DIMENSIONS)[number]

export const QUALITY_DIMENSION_LABEL: Record<QualityDimension, string> = {
  prose: '正文教材感',
  teaching: '教学完整性与深度',
  figures: '图示对题与选型',
  interactives: '互动课件教学价值',
  grounding: '接地与一致性',
  presentation: '富内容呈现',
}

export const qualityScore = z.number().int().min(1).max(5)

export const qualityIssue = z.object({
  dimension: z.enum(QUALITY_DIMENSIONS),
  /** 可定位的引用：段落行号 / 图示 id / 课件 code 等。 */
  location: z.string().min(1).max(120),
  problem: z.string().min(1).max(300),
  suggestion: z.string().min(1).max(300),
})
export type QualityIssue = z.infer<typeof qualityIssue>

export const sectionQuality = z.object({
  rubricVersion: z.number().int().min(1),
  /** 复核实际使用的模型（运营对账：评委是不是预期的那个）。 */
  model: z.string().min(1),
  scores: z.object({
    prose: qualityScore,
    teaching: qualityScore,
    figures: qualityScore,
    interactives: qualityScore,
    grounding: qualityScore,
    /**
     * 第 6 维（量表 v8 起）。读侧可缺：量表升维前复核的存量记录只有五维，整条判坏会让
     * 看板把已评分的节全显示成「未复核」。新写入由复核员输出解析保证六维必填。
     */
    presentation: qualityScore.optional(),
  }),
  /** 各维均分（保留一位小数；历史记录按当时维度的均分）。 */
  mean: z.number().min(1).max(5),
  passed: z.boolean(),
  /** 返工后仍不达标、已放行：教师面「质量待改」。 */
  flagged: z.boolean(),
  /** 已返工轮数（门禁最多 1；离线评估恒 0）。 */
  reviseRounds: z.number().int().min(0),
  issues: z.array(qualityIssue).max(8),
  judgedAt: z.string(),
})
export type SectionQuality = z.infer<typeof sectionQuality>

/**
 * 节上的复核记录（sections.quality 列与评估端点响应同形）：
 * 有分数 → result；复核员出错 → result 为 null、error 带人话原因（教师面显示「未复核」）。
 */
export const sectionQualityRecord = z
  .object({
    result: sectionQuality.nullable(),
    error: z.string().nullable(),
  })
  .refine((record) => (record.result === null) !== (record.error === null), {
    message: '复核记录二选一：有分数或带出错原因',
  })
export type SectionQualityRecord = z.infer<typeof sectionQualityRecord>

export const qualityEvaluateResponse = z.object({ quality: sectionQualityRecord })
export type QualityEvaluateResponse = z.infer<typeof qualityEvaluateResponse>
