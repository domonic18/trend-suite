import { z } from 'zod'

/**
 * 错误语义（arch/01 §2.4）：schema 校验失败返回**首个问题**（firstIssue），
 * 前端据此高亮第一个出错字段——不返回错误数组。
 */
export const errorCodes = [
  'invalid_request',
  'unauthenticated',
  'forbidden',
  'not_found',
  'conflict',
  'invalid_credentials',
  'too_many_requests',
  'payload_too_large',
  'unsupported_media_type',
  'unprocessable_media',
  // 模型未配置：对应阶段不可用（arch/07 §9.1「缺失行为」）。
  'model_not_configured',
  // 素材加工终态失败（arch/05 §3.8）。
  'processing_failed',
  // 课程方案门禁（arch/05 §5 阶段三）。
  // concept_conflict：同课程概念重名（验收尺子 409）。
  'concept_conflict',
  // outline_violation：微调新增目录外章节等目录先验违例。
  'outline_violation',
  // plan_not_draftable：素材未就绪 / 已有方案占用等不可触发起草。
  'plan_not_draftable',
  // plan_unresolved：存在未决项（低匹配分节 / 拒绝记录）时批准被挡。
  'plan_unresolved',
  // 节级生产（arch/05 §6）。
  // production_not_retryable：节不在挂起态，重试被挡。
  'production_not_retryable',
  // production_not_running：没有在跑/排队的制作任务，无「停止」可执行。
  'production_not_running',
  // production_already_running：制作已在跑，「继续」无意义。
  'production_already_running',
  // production_not_idle：本课制作任务在跑，改节状态（重试）被挡。
  'production_not_idle',
  // budget_exhausted：预算触顶，停止新增调用（arch/05 §14）。
  'budget_exhausted',
  // 学员端（arch/07）：额度预检不足，检索与浏览不受影响。
  'quota_exhausted',
  // 学员端授权（arch/02）：设备与令牌不匹配/登录过期/账号未授权。
  'device_mismatch',
  'auth_expired',
  'account_not_authorized',
  // account_disabled：账号已停用，不能登录（403）。
  'account_disabled',
  // 学员端播放：引用片段不存在 / 播放窗越出素材窗（409 playback_window_invalid）。
  'segment_not_found',
  'playback_window_invalid',
  // 素材治理（T19/T20）。
  // material_not_processing：素材没有进行中的加工任务，无「停止」可执行。
  'material_not_processing',
  // material_referenced：素材已产出理解成果（source units），不可直接删除。
  'material_referenced',
  // material_not_ready：追加素材所选素材未就绪或没有理解要点（A / B 不可执行，只可 C 只入库）。
  'material_not_ready',
  // 轻量编辑（教师端需求 T17）：触及事实锚 / 数值 / 容器块的结构性改动被保存管线拦下（422）。
  'edit_rejected',
  // 页版课件（arch/06 §14）不吃轻量编辑：正文 / 图块 / K 线编辑端点一律 409，改内容走重新制作。
  'deck_not_editable',
  // 签批与发布（教师端需求 T18，arch/05 §12）：就绪度未过 / 未签批 / 待重签 / 页面指纹过期。
  'course_not_ready',
  'approval_required',
  'approval_stale',
  'fingerprint_mismatch',
  'course_already_published',
  'course_not_published',
  // 已发布课程的写保护：先由运营下线再改。
  'course_published',
  'internal_error',
] as const

export const errorCode = z.enum(errorCodes)

export const firstIssue = z.object({
  path: z.string(),
  message: z.string(),
})

export const errorBody = z.object({
  error: z.object({
    code: errorCode,
    message: z.string(),
    firstIssue: firstIssue.optional(),
  }),
})

export type ErrorCode = (typeof errorCodes)[number]
export type FirstIssue = z.infer<typeof firstIssue>
