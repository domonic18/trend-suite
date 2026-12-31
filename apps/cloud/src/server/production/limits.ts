import 'server-only'

/**
 * 冻结阈值（docs/plan/01 §风险表：每迭代开工前冻结，标定后再调整）。
 * 并行度：arch/05 §6「单课并行度上限可配（起步 3–4）」取下限。
 * 节级重试：一节的 Agent 运行因可重试错误（超时/网络）失败时同 job 内重跑的上限。
 * 工具拒绝：一个产物工具在单次节运行内被复检拒绝的上限——超限即挂起（不产出无账本的重试调用）。
 */
export const MAX_SECTIONS_PARALLEL = 3
/** 尝试上限的真相源在 contracts（content 重批对账同引）；此处 re-export 保既有导入。 */
export { MAX_SECTION_ATTEMPTS } from '@trend-suite/contracts'
export const MAX_TOOL_REJECTS = 3

/**
 * 单次 LLM 调用的统一上限（替代旧逐步差异化——maxTokens 是上限非成本，
 * 输出多少由产物本身决定）：32K 输出 / 600s 超时。
 * 节运行外层墙钟兜底：worker 只有停滞检测（心跳）、无墙钟超时，长单轮要自己兜。
 */
export const SECTION_LLM_MAX_TOKENS = 32_000
export const SECTION_LLM_TIMEOUT_MS = 600_000
export const SECTION_WALL_CLOCK_MS = 45 * 60 * 1000

/**
 * 互动实验创意槽位（content.courseware_creative）的单次调用档位：创意模型强制
 * 思考且厂商不允许关闭/封顶（思考与正文共用 max_tokens，实测思考 7~10 万字符、
 * 正文不足 3k token），预算必须按「思考 + 正文」合计给；超时按实测最低吞吐
 * ~80 tok/s 兜（arch/06 §12）。富内容块迭代放宽了篇幅纪律（控件数 / 主图数 /
 * 行数不再硬限），档位同步上调；脚本与提示词两侧仍须同口径——脚本失控时加预算
 * 只是把超时变成等待。
 */
export const ARTIFACT_LLM_MAX_TOKENS = 64_000
export const ARTIFACT_LLM_TIMEOUT_MS = 900_000
/**
 * 创意槽位思考守卫（流式调用 runLlmTextStream 专用）：正文未开始时思考累计字符超过它
 * 即提前中止（llm_thinking_overflow）。标定：健康思考实测 ~6.8 万字符，指令与脚本矛盾
 * 引发的失控推演 >9 万——预算放宽后取其上，触发即止损，不陪跑完整个输出预算。
 */
export const ARTIFACT_THINKING_MAX_CHARS = 120_000
/**
 * 课程级创意熔断阈值（进程内、尽力而为）：同一课程连续 N 次创意槽位不可用 → 余下节
 * 直接跳过。创意模型一旦瘫痪，逐节陪跑一次超时就是整门课每节白等 ARTIFACT_LLM_TIMEOUT_MS。
 */
export const ARTIFACT_BREAKER_FAILURES = 2

/**
 * 节运行的图步数上限：沿用 deepagents 旧默认——真正的边界是墙钟与三连拒熔断，
 * 不是它；取值只需保证正常节（几十次工具调用）永远碰不到。
 */
export const SECTION_RECURSION_LIMIT = 10_000
/** ai_run 对账的时间下界回看余量：只挡历史轮次留下的孤儿行，本轮归属仍靠 FIFO。 */
export const SECTION_AI_RUN_LOOKBACK_MS = 5_000

/**
 * 页版车道（arch/05 §6.2）：整叠页一稿就是上万 token，且要反复看图改稿——输出预算
 * 与单次超时都比文章版宽；墙钟与图步数上限沿用节级口径（真正的边界是三连拒熔断）。
 */
export const DECK_LLM_MAX_TOKENS = 48_000
export const DECK_LLM_TIMEOUT_MS = 900_000
export const DECK_WALL_CLOCK_MS = 45 * 60 * 1000
export const DECK_RECURSION_LIMIT = 10_000
