import { z } from 'zod'
import { idShape } from './ids'
import { productionSectionStatus } from './enums'
import { sectionContentBodyStatus } from './content'
import { outlineNodeView } from './plans'

/**
 * 节级 Agent 生产（arch/05 §6，教师端需求 T10/T11）：
 * 批准方案后自动起跑，每节**一次 Agent 运行**自主完成全部产物（案例股/图示/
 * 回放课件/其余课件/正文/评审），产物必过工具级校验（拒绝≤3 次同对话自纠，
 * 超限挂起）；运行状态在 sections.run_* 列，绝不部分落库（对外只认 complete 节）。
 * 进度呈现收敛到制作台看板——对话流只承担对话与失败汇报。
 */

/** 产物计数（看板节行）：从产物表现算（案例股/图示/课件/正文字数），非步完成数。 */
export const productionSectionCounts = z.object({
  caseStocks: z.number().int().min(0),
  figures: z.number().int().min(0),
  widgets: z.number().int().min(0),
  replayWidgets: z.number().int().min(0),
  bodyChars: z.number().int().min(0),
})

/** 节运行状态：挂在 sections.run_status（pending|running|suspended|complete）。 */
export const productionRunStatus = z.enum(['pending', 'running', 'suspended', 'complete'])

export const productionSectionRow = z.object({
  /** outline 骨架节点 id（目录节，非 lesson）。 */
  sectionId: z.string().min(1),
  title: z.string(),
  order: z.number().int().min(0),
  /** 对外落库态：pending → complete（绝不部分落库）。 */
  status: productionSectionStatus,
  /** 节运行态；null = 还没进过本轮制作。 */
  runStatus: productionRunStatus.nullable(),
  /** 节级重试次数（挂起后重跑的次数）。 */
  runAttempts: z.number().int().min(0),
  /** 上次挂起/失败原因（教师可读）。 */
  runLastError: z.string().nullable(),
  /** 正文校验态（none 未产出 / draft 已过复检落库可预览）。 */
  bodyStatus: sectionContentBodyStatus,
  counts: productionSectionCounts,
  /** 评审结论（submit_review 工具落）；null = 未评审。 */
  reviewVerdict: z.enum(['pass', 'needs_work']).nullable(),
})

const productionRunJobView = z.object({
  id: z.string().regex(idShape.pipelineJob),
  courseId: z.string().regex(idShape.course),
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'canceled']),
  attempts: z.number().int().min(0),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  updatedAt: z.string(),
})

/**
 * 停止点（教师端需求 T21）：教师点「停止制作」后，一眼看到停在哪。
 *
 * 停止是**工具边界**安全中止：在途工具调用落定即停，已完成产物保留、
 * 挂起原因保留，改完可以继续（整节重跑，产物覆盖写）。
 */
export const productionStopView = z.object({
  /** true = 确实停下了；false = 本来就没在跑（无需停止）。 */
  stopped: z.boolean(),
  sectionId: z.string().nullable(),
  sectionTitle: z.string().nullable(),
  at: z.string(),
})

export const productionBoardView = z.object({
  courseId: z.string().regex(idShape.course),
  sections: z.array(productionSectionRow),
  /**
   * 课程目录树（courses.outline 口径：文本优先、jsonb 兜底）：制作台的大纲页签
   * 按 parentId 归拢成篇/章/课时树——sections 只有叶子节，层级全在这里。
   * 空数组 = 没有目录树（演示课等），前端回退平铺。
   */
  outline: z.array(outlineNodeView).default([]),
  job: productionRunJobView.nullable(),
  /** 停止点：有值 = 当前处于「已停止」状态（成果保留，可继续）。 */
  stop: productionStopView.nullable(),
})

export const productionBoardResponse = z.object({ board: productionBoardView })

export type ProductionSectionCounts = z.infer<typeof productionSectionCounts>
export type ProductionRunStatus = z.infer<typeof productionRunStatus>
export type ProductionSectionRow = z.infer<typeof productionSectionRow>
export type ProductionBoardView = z.infer<typeof productionBoardView>
export type ProductionBoardResponse = z.infer<typeof productionBoardResponse>
export type ProductionStopView = z.infer<typeof productionStopView>
