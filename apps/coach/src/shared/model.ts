import type { StudentQaContext } from '@trend-suite/contracts'

/** Host 与 Client 之间的本地 BFF 前缀（不是云端接口）。 */
export const COACH_API_PREFIX = '/trend-coach/api'

/** 凭据库 record key：`<scope>/<id>`，scope 是 bundle 的短标识。 */
export const COACH_GRANT_KEY = 'trend-coach/device'

export const COACH_PROTOCOL_VERSION = 1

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
