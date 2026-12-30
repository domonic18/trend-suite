import { z } from 'zod'
import { accountPassword, username } from './auth'
import { userRole, userStatus } from './enums'
import { idShape } from './ids'

/** 手机号：11 位大陆手机号，前后空白归一后校验。 */
export const accountPhone = z
  .string()
  .trim()
  .regex(/^1[3-9]\d{9}$/, '手机号格式不正确')

export const createAccountRequest = z.object({
  username,
  password: accountPassword,
  role: userRole,
  displayName: z.string().min(1).max(64).optional(),
  phone: accountPhone.optional(),
})

export const accountView = z.object({
  id: z.string().regex(idShape.user),
  username: z.string(),
  role: userRole,
  status: userStatus,
  displayName: z.string().nullable(),
  phone: z.string().nullable(),
  /** 是否可学习课程：学员看课程权限开通态（新建默认 false）；非学员恒 true（不受门禁）。 */
  courseAccess: z.boolean(),
  createdAt: z.string(),
})

export const createAccountResponse = z.object({ account: accountView })

/** 账号编辑：至少改一项；displayName / phone 传 null 清空；courseAccess 只对学员账号生效。 */
export const updateAccountRequest = z
  .object({
    displayName: z.string().min(1, '显示名至少 1 个字符').max(64).nullable().optional(),
    role: userRole.optional(),
    status: userStatus.optional(),
    phone: accountPhone.nullable().optional(),
    courseAccess: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.displayName !== undefined ||
      value.role !== undefined ||
      value.status !== undefined ||
      value.phone !== undefined ||
      value.courseAccess !== undefined,
    { message: '至少修改一项' },
  )

export const updateAccountResponse = z.object({ account: accountView })

export const accountPasswordResetRequest = z.object({ password: accountPassword })

export const accountPasswordResetResponse = z.object({ ok: z.literal(true) })

/** 账号列表行：账号视图 + 额度余额 / 累计消耗（非学员账号额度列恒 0、不展示）。 */
export const accountListItem = accountView.extend({
  balance: z.number().int().nonnegative(),
  consumed: z.number().int().nonnegative(),
})

export const accountListResponse = z.object({ items: z.array(accountListItem) })

export const quotaGrantRequest = z.object({
  delta: z.number().int().min(1, '发放额度至少 1 次').max(100000, '单次最多发放 100000 次'),
  note: z.string().trim().min(1, '备注不能为空').max(120, '备注最长 120 个字符').optional(),
  idempotencyKey: z.string().min(8).max(128),
})

export const quotaLedgerEntryView = z.object({
  id: z.string().min(1),
  delta: z.number().int(),
  reason: z.string().min(1),
  summary: z.string().nullable(),
  createdAt: z.string(),
})

export const quotaGrantResponse = z.object({
  balance: z.number().int().nonnegative(),
  entry: quotaLedgerEntryView,
})

export const accountQuotaDetailResponse = z.object({
  userId: z.string().regex(idShape.user),
  balance: z.number().int().nonnegative(),
  consumed: z.number().int().nonnegative(),
  ledger: z.array(quotaLedgerEntryView),
})

export type CreateAccountRequest = z.infer<typeof createAccountRequest>
export type AccountView = z.infer<typeof accountView>
export type CreateAccountResponse = z.infer<typeof createAccountResponse>
export type UpdateAccountRequest = z.infer<typeof updateAccountRequest>
export type UpdateAccountResponse = z.infer<typeof updateAccountResponse>
export type AccountPasswordResetRequest = z.infer<typeof accountPasswordResetRequest>
export type AccountPasswordResetResponse = z.infer<typeof accountPasswordResetResponse>
export type AccountListItem = z.infer<typeof accountListItem>
export type AccountListResponse = z.infer<typeof accountListResponse>
export type QuotaGrantRequest = z.infer<typeof quotaGrantRequest>
export type QuotaLedgerEntryView = z.infer<typeof quotaLedgerEntryView>
export type QuotaGrantResponse = z.infer<typeof quotaGrantResponse>
export type AccountQuotaDetailResponse = z.infer<typeof accountQuotaDetailResponse>
