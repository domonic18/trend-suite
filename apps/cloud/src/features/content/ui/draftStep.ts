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
 * 对话流里的起草状态文案：只表达「还在跑」——步骤细节由起草留痕（plan_drafting
 * → plan_drafted）与大纲页骨架卡进度承载，不再在对话流里报内部步骤与尝试次数。
 */
export function draftingLabelOf(job: {
  step?: string | null
  attempts?: number
} | null): string | null {
  return job ? 'Agent 正在起草方案…' : null
}
