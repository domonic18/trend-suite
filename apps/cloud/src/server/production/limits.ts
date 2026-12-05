import 'server-only'

/**
 * 冻结阈值（docs/plan/01 §风险表：每迭代开工前冻结，标定后再调整）。
 * 并行度：arch/05 §6「单课并行度上限可配（起步 3–4）」取下限。
 * 节级重试：一节的 Agent 运行因可重试错误（超时/网络）失败时同 job 内重跑的上限。
 * 工具拒绝：一个产物工具在单次节运行内被复检拒绝的上限——超限即挂起（不产出无账本的重试调用）。
 */
export const MAX_SECTIONS_PARALLEL = 3
export const MAX_SECTION_ATTEMPTS = 3
export const MAX_TOOL_REJECTS = 3

/**
 * 单次 LLM 调用的统一上限（替代旧逐步差异化——maxTokens 是上限非成本，
 * 输出多少由产物本身决定）：32K 输出 / 600s 超时。
 * 节运行外层墙钟兜底：worker 只有停滞检测（心跳）、无墙钟超时，长单轮要自己兜。
 */
export const SECTION_LLM_MAX_TOKENS = 32_000
export const SECTION_LLM_TIMEOUT_MS = 600_000
export const SECTION_WALL_CLOCK_MS = 45 * 60 * 1000
