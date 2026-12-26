import type { StudentAskResponse, StudentQaContext } from '@trend-suite/contracts'
import type { CoachLastQa, CoachStudyState } from '../shared/model.js'

interface SessionStudyState {
  context?: StudentQaContext
  lastQa?: CoachLastQa
}

const MAX_SESSIONS = 400

/**
 * 本机、进程内的学习位置缓存。它是 UI → DSH Agent 的上下文桥：
 * - 不写凭据库、不写文件、不进入指标；
 * - 课程学习面板写入全局活动上下文（无 session 归属），DSH 会话优先用自己同步的上下文；
 * - Host 卸载即随内存消失。
 */
export class StudyStore {
  private readonly states = new Map<string, SessionStudyState>()
  private activeContext: StudentQaContext | undefined

  private touch(sessionId: string): SessionStudyState {
    const state = this.states.get(sessionId) ?? {}
    if (this.states.has(sessionId)) this.states.delete(sessionId)
    this.states.set(sessionId, state)
    if (this.states.size > MAX_SESSIONS) {
      const oldest = this.states.keys().next().value
      if (oldest !== undefined) this.states.delete(oldest)
    }
    return state
  }

  setContext(sessionId: string | undefined, context: StudentQaContext | null): void {
    const key = sessionId?.trim() ?? ''
    if (key === '') {
      this.activeContext = context === null ? undefined : { ...context }
      return
    }
    const state = this.touch(key)
    if (context === null) {
      delete state.context
    } else {
      state.context = { ...context }
    }
  }

  getContext(sessionId: string | undefined): StudentQaContext | undefined {
    const key = sessionId?.trim() ?? ''
    const context = (key === '' ? undefined : this.states.get(key)?.context) ?? this.activeContext
    return context === undefined ? undefined : { ...context }
  }

  recordQa(sessionId: string | undefined, response: StudentAskResponse): void {
    if (sessionId === undefined || sessionId.trim() === '') return
    const state = this.touch(sessionId)
    state.lastQa = {
      requestId: response.requestId,
      outcome: response.outcome,
      citations: response.citations.map((citation) => ({ ...citation })),
      nearest: response.nearest.map((topic) => ({ ...topic })),
      usage: { charged: response.usage.charged, balance: response.usage.balance, unit: response.usage.unit },
      recordedAt: Date.now(),
    }
  }

  /** 问答失败也记录，避免右栏继续展示上一次的成功答案造成误读。 */
  recordQaFailure(sessionId: string | undefined, errorCode: string): void {
    if (sessionId === undefined || sessionId.trim() === '') return
    const state = this.touch(sessionId)
    state.lastQa = {
      requestId: `failed-${Date.now()}`,
      outcome: 'error',
      errorCode,
      citations: [],
      nearest: [],
      recordedAt: Date.now(),
    }
  }

  getState(sessionId: string): CoachStudyState {
    const state = this.states.get(sessionId)
    if (state === undefined) return {}
    return {
      ...(state.context === undefined ? {} : { context: { ...state.context } }),
      ...(state.lastQa === undefined ? {} : { lastQa: structuredClone(state.lastQa) }),
    }
  }
}
