import { z } from 'zod'
import { idShape } from './ids'
import { productionSectionStatus, productionTaskStatus } from './enums'
import { sectionContentBodyStatus } from './content'
import { outlineNodeView } from './plans'

/**
 * 逐节九步生产引擎（arch/05 §6，教师端需求 T10）：
 * 批准方案后自动起跑，确定性状态机强制九步顺序；断点续跑、
 * 失败回灌（≤3）超限转人工待办，绝不部分落库（对外只认 complete 节）。
 */

/**
 * 生产步数（唯一真相源）：服务端 STEP_DEFS 的长度、前端的「第 N 步」文案、
 * 契约里的步序上限都取这里——三处各写一个 9 就会漂。
 */
export const PRODUCTION_STEP_COUNT = 9

const productionTaskView = z.object({
  step: z.number().int().min(1).max(PRODUCTION_STEP_COUNT),
  /** 步骤键（如 case_stocks / section_draft），前端用它映射中文标签与配色。 */
  key: z.string().min(1),
  /** 中文步名（服务端唯一口径——前端不再各写一份标签）。 */
  label: z.string().min(1),
  status: productionTaskStatus,
  attempts: z.number().int().min(0),
  lastError: z.string().nullable(),
  updatedAt: z.string(),
})

export const productionSectionRow = z.object({
  /** outline 骨架节点 id（目录节，非 lesson）。 */
  sectionId: z.string().min(1),
  title: z.string(),
  order: z.number().int().min(0),
  status: productionSectionStatus,
  /** 产出计数 = done 步数（九步全过即 PRODUCTION_STEP_COUNT）。 */
  products: z.number().int().min(0).max(PRODUCTION_STEP_COUNT),
  /** 正文校验态（none 未产出 / draft 已过复检落库可预览）。 */
  bodyStatus: sectionContentBodyStatus,
  tasks: z.array(productionTaskView).min(1).max(PRODUCTION_STEP_COUNT),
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
 * 停止是**步边界**安全中止：当前步跑完就停，已完成的步成果保留、
 * 回灌预算保留（attempts 不清零），改完可以继续。
 */
export const productionStopView = z.object({
  /** true = 确实停下了；false = 本来就没在跑（无需停止）。 */
  stopped: z.boolean(),
  sectionId: z.string().nullable(),
  sectionTitle: z.string().nullable(),
  /** 停下时所在的步序（1–PRODUCTION_STEP_COUNT）；null = 还没开跑。 */
  step: z.number().int().min(1).max(PRODUCTION_STEP_COUNT).nullable(),
  stepKey: z.string().nullable(),
  stepLabel: z.string().nullable(),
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

export type ProductionSectionRow = z.infer<typeof productionSectionRow>
export type ProductionBoardView = z.infer<typeof productionBoardView>
export type ProductionBoardResponse = z.infer<typeof productionBoardResponse>
export type ProductionStopView = z.infer<typeof productionStopView>
