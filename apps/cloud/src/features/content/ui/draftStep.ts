/**
 * 起草进度文案（纯函数）：后台起草要跑 2~5 分钟，只说「正在起草」等于黑箱——
 * 教师看不出是卡在读素材、代拟目录、生成课时还是自检。
 *
 * 步骤码来自服务端 drafter 的 updateJobProgress（唯一真相源）：
 * pending → corpus → outlining → drafting → validating → done。
 */

const STEP_LABEL: Record<string, string> = {
  pending: '排队中',
  corpus: '读素材教学要点中',
  outlining: '代拟目录中',
  drafting: '生成课时、概念图与术语中',
  validating: '自检中',
  done: '已完成',
}

/** 步骤码 → 给教师看的一句话（未知步骤按码原样透出，不编）。 */
export function draftStepLabel(step: string | null | undefined): string | null {
  if (!step) return null
  return STEP_LABEL[step] ?? step
}

/**
 * 对话流里的起草状态文案：步骤 + 重试次数。
 * 步骤未知时退回「Agent 正在起草方案…」。
 */
export function draftingLabelOf(job: {
  step?: string | null
  attempts?: number
} | null): string | null {
  if (!job) return null
  const label = draftStepLabel(job.step)
  const attempt = job.attempts && job.attempts > 1 ? `（第 ${job.attempts} 次尝试）` : ''
  if (!label) return `Agent 正在起草方案${attempt}…`
  return `Agent 正在${label}${attempt}…`
}
