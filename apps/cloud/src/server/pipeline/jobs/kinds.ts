/**
 * 加工任务队列的 kind（唯一真相源）：worker 按 kind 分派，各域入队时引用同一份常量。
 *
 * 此前五种 kind 各自散在调用点硬编码字符串——worker 的 switch 与入队处对不上时，
 * 任务会落进 default 分支直接判失败，且没有任何编译期提示。
 */
export const JOB_KIND = {
  /** 素材加工（arch/02 §4 媒体管线：抽取音频 → 转写 → 关键帧）。 */
  ingest: 'ingest',
  /** 分段加工（按 stage 跑其中一段）。 */
  mediaStage: 'media_stage',
  /** 方案起草（教师要目录、概念图与术语）。 */
  curriculumDraft: 'curriculum_draft',
  /** 逐节内容生产（arch/05 §6）。 */
  productionRun: 'production_run',
  /** 会话任务（arch/08 §3，工作单元是线程）。 */
  agentChat: 'agent_chat',
} as const

export type JobKind = (typeof JOB_KIND)[keyof typeof JOB_KIND]

/**
 * 素材类 kind（素材库域，与 Agent 无关）：上传后加工与分段重跑。
 * 判据见 arch/08 §1 边界例外——素材归人而非归课，素材动作不产生课程内容，
 * 也不触发模型调用；因此这两种活是**唯一**允许由 HTTP 直连入队的。
 */
export const ASSET_JOB_KINDS = [JOB_KIND.ingest, JOB_KIND.mediaStage] as const

export type AssetJobKind = (typeof ASSET_JOB_KINDS)[number]

/** 其余 kind 一律由 Agent 入队（方案起草、逐节生产、会话运行）。 */
export type AgentJobKind = Exclude<JobKind, AssetJobKind>

/**
 * 课程级任务的初始 step（还没跑起来）：与 status 的 'queued' 同字易混，
 * 单独命名——step 是「跑到哪一步」的标签，status 才是队列状态。
 */
export const JOB_STEP_PENDING = 'pending'

/** 素材级任务的初始 step：与素材的 processStep 词表一致（已上传待加工）。 */
export const JOB_STEP_UPLOADED = 'uploaded'
