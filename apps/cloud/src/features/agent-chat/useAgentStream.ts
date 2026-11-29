'use client'

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { AgentPhase } from '@trend-suite/contracts'
import { answerAgentQuestion, openAgentEvents, sendAgentMessage, stopAgentRun, streamAgent } from './api'
import { createAgentStreamCore, type AgentStreamApi } from './stream-core'

export type AgentStream = ReturnType<typeof useAgentStream>

/** 控制器用的端点集合（与 ./api 一一对应，测试时可替换）。 */
const agentApi: AgentStreamApi = {
  openEvents: openAgentEvents,
  poll: streamAgent,
  send: sendAgentMessage,
  answer: answerAgentQuestion,
  stop: stopAgentRun,
}

/**
 * 对话流数据层（arch/08 §3）：并发逻辑在 stream-core（可单测），
 * 这里只把它接到 React 上——订阅状态、随课程/阶段重建、卸载即停。
 */
export function useAgentStream(courseId: string, phase: AgentPhase) {
  const core = useMemo(
    () => createAgentStreamCore({ courseId, phase, api: agentApi }),
    [courseId, phase],
  )
  useEffect(() => {
    core.start()
    return () => core.dispose()
  }, [core])
  const state = useSyncExternalStore(core.subscribe, core.getSnapshot, core.getSnapshot)
  return {
    ...state,
    send: core.send,
    answer: core.answer,
    stop: core.stopRun,
  }
}
