import type { StudentQaContext } from '@trend-suite/contracts'

interface SessionStudyState {
  context?: StudentQaContext
}

const MAX_SESSIONS = 400

/**
 * 本机、进程内的学习位置暂存：课程面板把当前学习位置写进来（主面板没有会话归属，
 * 只用一份全局活动上下文）。不写凭据库、不写文件、不进入指标；Host 卸载即随内存消失。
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
}
