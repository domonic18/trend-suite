import 'server-only'

/**
 * 会话引擎的冻结阈值（chat 车道）：轮数与输出预算定引擎节奏，摘录截断定
 * 教师可见面的密度。与 production/limits.ts 同形——用时引名不引值。
 */

/** 一个 agent_chat 任务内最多跑的模型轮数（排空新输入的上限）。 */
export const MAX_TURNS_PER_RUN = 8

/**
 * 单轮输出预算：推理型模型的思考与正文共用 max_tokens——2048 在实测里够用，
 * 但思考长一点就会撞上限被截断，给到 4096 留一倍余量。
 */
export const CHAT_MAX_TOKENS = 4096

/** 单轮超时：同上游吞吐波动（实测 79～266 tok/s），120s 太紧。 */
export const CHAT_TIMEOUT_MS = 300_000

/** 工具行参数摘要的截断口径（按参数分档：教师给的文本 26、节 id 20、兜底原始 JSON 40）。 */
export const ARGS_SUMMARY_CLIP = { feedback: 26, question: 26, sectionId: 20, raw: 40 } as const

/** 工具结果的教师视角摘录上限（工具回的人话句子原样带，超长截断）。 */
export const RESULT_SUMMARY_MAX = 80

/** 待处理输入渲染窗口：制作期系统事件可能连续几十条，只带最近一窗防上下文灌爆。 */
export const PENDING_RENDER_WINDOW = 30

/** 迭代挂账回看余量：取本轮最早未消费的 ai_run 时向轮起点前多看 1s（容忍时钟毛刺）。 */
export const AI_RUN_LOOKBACK_MS = 1_000
