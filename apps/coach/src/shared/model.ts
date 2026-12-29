import type {
  StudentCitation,
  StudentDevicePollResponse,
  StudentNearestTopic,
  StudentQaContext,
  StudentQaUsage,
} from '@trend-suite/contracts'

/** Host 与 Client 之间的本地 BFF 前缀（不是云端接口）。 */
export const COACH_API_PREFIX = '/trend-coach/api'

/** 凭据库 record key：`<scope>/<id>`，scope 是 bundle 的短标识。 */
export const COACH_GRANT_KEY = 'trend-coach/device'

export const COACH_PROTOCOL_VERSION = 1

/** 插件注册到 DSH LLM 适配层的 provider 与模型标识。 */
export const COACH_PROVIDER_ID = 'trend-coach'
export const COACH_MODEL_ID = 'trend-coach-qa'

/** 回答末尾随文下发的三个围栏块语言标识（由客户端围栏层渲染成芯片/提示）。 */
export const COACH_CITATIONS_FENCE = 'trend-citations'
export const COACH_NEAREST_FENCE = 'trend-nearest'
export const COACH_USAGE_FENCE = 'trend-usage'

/** 面板内对话的问答幂等键前缀：`coach-ask:panel:<questionId>`（重试复用同一键不重复扣费）。 */
export const PANEL_ASK_IDEMPOTENCY_PREFIX = 'coach-ask:panel:'

/** 面板内对话本机持久化上限：每课保留最近 60 条消息、全局最近提问 20 条。 */
export const CHAT_MESSAGES_PER_COURSE = 60
export const CHAT_RECENT_LIMIT = 20

/** 当前安装状态只暴露「是否已有凭据」与连接地址，不向页面返回令牌。 */
export interface CoachStatus {
  signedIn: boolean
  cloudBaseUrl: string
  protocolVersion: 1
  grantExpiresAt?: string
  configError?: string
  canConfigure: boolean
}

/** 云端轮询响应中去掉 grant 的公开部分；grant 只进本机凭据库。 */
export type CoachDevicePoll = Omit<StudentDevicePollResponse, 'grant'>

export interface CoachErrorBody {
  error: {
    code: string
    message: string
  }
}

export interface CoachSettingsRequest {
  cloudBaseUrl: string
}

/**
 * Client 把当前打开的学习位置同步到 Host，只放在进程内存里。
 * 课程学习主面板没有会话归属，用缺省的 sessionId 写入全局活动上下文。
 */
export interface CoachStudyContextRequest {
  sessionId?: string
  context: StudentQaContext | null
}

/** 最近一次通过 DSH 对话框触发的云端答疑；只留追溯所需的摘要，不保存回答正文。 */
export interface CoachLastQa {
  requestId: string
  outcome: 'answered' | 'not_covered' | 'error'
  /** outcome=error 时为云端错误码（如 quota_exhausted）；成功时为空。 */
  errorCode?: string
  citations: StudentCitation[]
  nearest: StudentNearestTopic[]
  usage?: StudentQaUsage
  recordedAt: number
}

export interface CoachStudyState {
  context?: StudentQaContext
  lastQa?: CoachLastQa
}
