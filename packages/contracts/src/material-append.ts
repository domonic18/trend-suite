import { z } from 'zod'
import { idShape } from './ids'
import { productionSectionStatus } from './enums'
import { sectionContentBodyStatus } from './content'
import { productionRunStatus } from './production'

/**
 * 追加素材三选一（教师端需求 T9 / arch/05 §10）：课程做到一半补素材——工作台
 * 先只读展示影响面（哪些节会被重评），教师确认后才执行；三种处置 A 只补这节 /
 * B 重做课程骨架 / C 只入库暂不生产；决策持久化，重复触发不重复重置。
 */

export const materialAppendDisposition = z.enum([
  'patch_section',
  'rebuild_skeleton',
  'store_only',
])
export type MaterialAppendDisposition = z.infer<typeof materialAppendDisposition>

export const MATERIAL_APPEND_DISPOSITION_LABEL: Record<MaterialAppendDisposition, string> = {
  patch_section: '只补这节',
  rebuild_skeleton: '重做课程骨架',
  store_only: '只入库暂不生产',
}

export const materialAppendDecisionState = z.enum(['pending', 'applied', 'failed'])
export type MaterialAppendDecisionState = z.infer<typeof materialAppendDecisionState>

/** 决策记录（material_appends 行视图）：素材名快照随决策留档，素材删了记录也在。 */
export const materialAppendDecisionView = z.object({
  id: z.string().regex(idShape.materialAppend),
  courseId: z.string().regex(idShape.course),
  assetId: z.string().regex(idShape.mediaAsset),
  assetName: z.string(),
  disposition: materialAppendDisposition,
  /** A 的目标节（outline 骨架节点 id）；B / C 为 null。 */
  sectionId: z.string().nullable(),
  /** 受影响节（A = 目标节；B 在批准对账后回写实际重置集合；C 为空）。 */
  affectedSectionIds: z.array(z.string()),
  state: materialAppendDecisionState,
  /** 失败原因（人话）；非 failed 为 null。 */
  note: z.string().nullable(),
  createdAt: z.string(),
  appliedAt: z.string().nullable(),
})
export type MaterialAppendDecisionView = z.infer<typeof materialAppendDecisionView>

/** 影响面里的一节：是否会被重评 + 人话原因（概念 / 术语命中、教学要点重合）。 */
export const materialAppendSectionImpact = z.object({
  sectionId: z.string().min(1),
  title: z.string(),
  order: z.number().int().min(0),
  status: productionSectionStatus,
  runStatus: productionRunStatus.nullable(),
  bodyStatus: sectionContentBodyStatus,
  affected: z.boolean(),
  reasons: z.array(z.string()).max(5),
})
export type MaterialAppendSectionImpact = z.infer<typeof materialAppendSectionImpact>

/** 只读影响面预览（GET append/preview）：不改任何库内状态。 */
export const materialAppendPreviewResponse = z.object({
  courseId: z.string().regex(idShape.course),
  asset: z.object({
    id: z.string().regex(idShape.mediaAsset),
    fileName: z.string(),
    durationS: z.number().nullable(),
    /** 素材已归属本课或已在本课规划素材里 = 追加过一次（仍可按新处置再追加）。 */
    alreadyInCourse: z.boolean(),
  }),
  /** 素材理解产出的证据单元数与教学要点条数（0 = 还没理解，只能选 C）。 */
  unitCount: z.number().int().min(0),
  pointCount: z.number().int().min(0),
  sections: z.array(materialAppendSectionImpact),
  affectedCount: z.number().int().min(0),
  /** 本课制作任务空闲（A / B 的前提；false 时只能选 C）。 */
  productionIdle: z.boolean(),
  /** 方案起草任务在进行中（B 的前提）。 */
  drafting: z.boolean(),
  /** 本课历史追加决策（新 → 旧）。 */
  decisions: z.array(materialAppendDecisionView),
})
export type MaterialAppendPreviewResponse = z.infer<typeof materialAppendPreviewResponse>

export const applyMaterialAppendRequest = z.object({
  assetId: z.string().regex(idShape.mediaAsset),
  disposition: materialAppendDisposition,
  /** A 必须给：目标节（outline 骨架节点 id，即 sections.section_id）。 */
  sectionId: z.string().min(1).max(64).optional(),
})
export type ApplyMaterialAppendRequest = z.infer<typeof applyMaterialAppendRequest>

export const applyMaterialAppendResponse = z.object({
  decision: materialAppendDecisionView,
  /** 同一决策此前已执行过：本次未做任何重置 / 入队。 */
  duplicate: z.boolean(),
  /** A：制作任务已排队。 */
  productionQueued: z.boolean(),
  /** B：方案起草任务已排队（课程回到方案阶段）。 */
  redrafting: z.boolean(),
})
export type ApplyMaterialAppendResponse = z.infer<typeof applyMaterialAppendResponse>
