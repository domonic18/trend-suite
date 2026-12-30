import { z } from 'zod'

/** 角色与状态枚举（arch/03 §2.1）：跨端引用同一份，避免各端各写一套字面量。 */
export const userRoles = ['student', 'producer', 'operator', 'admin'] as const
export const userRole = z.enum(userRoles)

export const userStatuses = ['active', 'disabled'] as const
export const userStatus = z.enum(userStatuses)

export const courseStatuses = ['draft', 'published'] as const
export const courseStatus = z.enum(courseStatuses)

export const mediaAssetStatuses = [
  'awaiting_upload',
  'uploaded',
  'processing',
  'ready',
  'failed',
] as const
export const mediaAssetStatus = z.enum(mediaAssetStatuses)

/** 方案版本状态（arch/05 §5 阶段三）：reject 旧行落 rejected + 另起新 draft。 */
export const planStatuses = ['draft', 'approved', 'superseded', 'rejected'] as const
export const planStatus = z.enum(planStatuses)

/** 方案来源：起草 / 打回重起草 / 结构化微调派生。 */
export const planOrigins = ['initial', 'revision', 'tweak'] as const
export const planOrigin = z.enum(planOrigins)

/** 概念依赖边类型（arch/03 §2.2）：prerequisite 子图无环由应用层校验。 */
export const conceptEdgeKinds = ['prerequisite', 'related'] as const
export const conceptEdgeKind = z.enum(conceptEdgeKinds)

/** 分节证据匹配度结论：低于阈值（0.5）判 low_match，批准前需教师裁决。 */
export const sectionMatchStatuses = ['ok', 'low_match'] as const
export const sectionMatchStatus = z.enum(sectionMatchStatuses)

/** 逐节生产产物节状态：pending（生产中）→ complete（全部产物齐备）；对外只认 complete。 */
export const productionSectionStatuses = ['pending', 'complete'] as const
export const productionSectionStatus = z.enum(productionSectionStatuses)

/** 生产工作台入口角色：学员不可见（教师端需求 T1）。 */
export const workbenchRoles = ['producer', 'operator', 'admin'] as const
export const workbenchRole = z.enum(workbenchRoles)

export function isWorkbenchRole(role: (typeof userRoles)[number]): boolean {
  return (workbenchRoles as readonly string[]).includes(role)
}

/** 运营台只读准入（arch/07 §9 演进）：producer 可看模型配置/行情源，admin 可写。
 *  route 层只引用这组常量，不得再手写角色数组——同一策略多处手写 = 改一处漏一处。 */
export const opsReadRoles = ['producer', 'operator', 'admin'] as const
/** 运营台写权限：模型条目 / 行情源 / 槽位绑定的新增修改删除。 */
export const opsWriteRoles = ['admin'] as const
/** 账号管理准入（不随运营台只读放开）：operator / admin。 */
export const accountAdminRoles = ['operator', 'admin'] as const
/** 额度发放对象（运营台需求 A3）：学员，以及用学员端验证 / 巡检的管理员。 */
export const quotaGrantRoles = ['student', 'admin'] as const
/** 签批与发布准入（教师端需求 T18）：operator / admin；教师（producer）不可签批或发布。 */
export const publishRoles = ['operator', 'admin'] as const

export function canWriteOps(role: (typeof userRoles)[number]): boolean {
  return (opsWriteRoles as readonly string[]).includes(role)
}

export function isQuotaGrantRole(role: (typeof userRoles)[number]): boolean {
  return (quotaGrantRoles as readonly string[]).includes(role)
}

export type UserRole = z.infer<typeof userRole>
export type UserStatus = z.infer<typeof userStatus>
export type CourseStatus = z.infer<typeof courseStatus>
export type MediaAssetStatus = z.infer<typeof mediaAssetStatus>
export type WorkbenchRole = z.infer<typeof workbenchRole>
export type ProductionSectionStatus = z.infer<typeof productionSectionStatus>
