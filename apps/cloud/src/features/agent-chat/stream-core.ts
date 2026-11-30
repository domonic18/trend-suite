import type {
  AgentLiveTurnView,
  AgentMessageView,
  AgentPhase,
  AgentStreamResponse,
  AnswerQuestionResponse,
  SendMessageResponse,
} from '@trend-suite/contracts'
import { splitSseFrames } from './sse'

/**
 * 对话流控制器（arch/08 §3）：SSE 事件流主通道（fetch 流式读取 + 帧解析），
 * 断流自动重连；连续失败 3 次永久降级轮询。
 *
 * 与 React 解耦（useSyncExternalStore 适配）：并发逻辑——重连、游标、降级、
 * 卸载——是这块最容易出错的部分，放进纯 TS 才能单测；组件只订阅状态。
 */

/** 降级轮询节奏（ms）：与 lib/polling.ts 的 POLL_MS 不是一回事，别混用。 */
const AGENT_POLL_MS = 2_500
/** SSE 连续失败到此次数后永久降级轮询。 */
const SSE_MAX_FAILURES = 3
/** 重连退避基数（ms）：第 n 次失败等 n 倍。 */
const SSE_RETRY_MS = 1_500

export type AgentStreamState = {
  messages: AgentMessageView[]
  agentBusy: boolean
  pendingQuestionId: string | null
  /** 本轮「进行中」的助手状态（正文/思考/工具调用）；无在途轮次时为 null。 */
  live: AgentLiveTurnView | null
  error: string | null
  degraded: boolean
  /** 最新消息 seq——右栏以它作 refreshKey 联动重取。 */
  lastSeq: number
}

/** 控制器用到的五个端点（默认取 ./api，测试可换掉）。 */
export type AgentStreamApi = {
  openEvents: (
    courseId: string,
    phase: AgentPhase,
    lastEventId: number | null,
    signal: AbortSignal,
  ) => Promise<ReadableStream<Uint8Array>>
  poll: (courseId: string, phase: AgentPhase, cursor: number) => Promise<AgentStreamResponse>
  send: (courseId: string, phase: AgentPhase, text: string) => Promise<SendMessageResponse>
  answer: (
    courseId: string,
    messageId: string,
    optionIndex: number,
    note?: string,
  ) => Promise<AnswerQuestionResponse>
  stop: (courseId: string, phase: AgentPhase) => Promise<unknown>
}

export type AgentStreamCore = {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => AgentStreamState
  start: () => void
  dispose: () => void
  send: (text: string) => Promise<void>
  answer: (messageId: string, optionIndex: number, note?: string) => Promise<void>
  stopRun: () => Promise<void>
}

export function createAgentStreamCore(input: {
  courseId: string
  phase: AgentPhase
  api: AgentStreamApi
  /** 重试与轮询间隔（测试用更短的值）。 */
  timing?: { retryMs?: number; pollMs?: number }
}): AgentStreamCore {
  const { courseId, phase, api } = input
  const retryMs = input.timing?.retryMs ?? SSE_RETRY_MS
  const pollMs = input.timing?.pollMs ?? AGENT_POLL_MS

  let state: AgentStreamState = {
    messages: [],
    agentBusy: false,
    pendingQuestionId: null,
    live: null,
    error: null,
    degraded: false,
    lastSeq: 0,
  }
  const listeners = new Set<() => void>()
  /**
   * 增量游标：已消费到的消息 seq。两条通道带的是同一个值——
   * 轮询用查询串 cursor，事件流用 Last-Event-ID 头。
   */
  let cursor = 0
  let pulling = false
  /** 本轮是否在跑（严格模式下 effect 会挂载→卸载→再挂载，必须能重启）。 */
  let running = false
  let controller: AbortController | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null

  const emit = (patch: Partial<AgentStreamState>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }

  /** 合并一次快照：去重按消息 id，排序按 seq；无变化不惊动订阅者。 */
  const applySnapshot = (data: AgentStreamResponse) => {
    if (data.cursor > cursor) cursor = data.cursor
    const seen = new Set(state.messages.map((message) => message.id))
    const fresh = data.messages.filter((message) => !seen.has(message.id))
    // live 单独变化也要 emit：流式正文只改 live、不改消息——
    // 这里若提前返回，界面就停在「Agent 正在工作…」不动了。
    const live = data.live ?? null
    const liveChanged = live !== state.live
    if (fresh.length === 0) {
      if (
        data.agentBusy === state.agentBusy &&
        data.pendingQuestionId === state.pendingQuestionId &&
        !liveChanged
      ) {
        return
      }
      emit({ agentBusy: data.agentBusy, pendingQuestionId: data.pendingQuestionId, live })
      return
    }
    const messages = [...state.messages, ...fresh].sort((a, b) => a.seq - b.seq)
    emit({
      messages,
      agentBusy: data.agentBusy,
      pendingQuestionId: data.pendingQuestionId,
      live,
      lastSeq: messages.reduce((max, message) => Math.max(max, message.seq), 0),
    })
  }

  const pull = async () => {
    if (pulling || !running) return
    pulling = true
    try {
      applySnapshot(await api.poll(courseId, phase, cursor))
      if (state.error !== null) emit({ error: null })
    } catch (err) {
      emit({ error: (err as Error).message })
    } finally {
      pulling = false
    }
  }

  const ensurePolling = () => {
    if (pollTimer || !running) return
    pollTimer = setInterval(() => void pull(), pollMs)
  }

  /** SSE 主通道：帧 = agentStreamResponse；正常收口（服务端 10 分钟）立即重连，
   * 失败退避重试，连续 3 次失败降级轮询。 */
  const runSse = async (signal: AbortSignal) => {
    let failures = 0
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    while (!signal.aborted && running && failures < SSE_MAX_FAILURES) {
      try {
        const body = await api.openEvents(courseId, phase, cursor > 0 ? cursor : null, signal)
        failures = 0
        const reader = body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break // 服务端主动收口 → 立即重连
          buffer += decoder.decode(value, { stream: true })
          const { frames, rest } = splitSseFrames(buffer)
          buffer = rest
          for (const frame of frames) {
            if (frame.id !== null) {
              // 帧 id 与快照 cursor 同口径（消息 seq）：坏帧丢了也不至于重连倒退。
              const parsed = Number(frame.id)
              if (Number.isFinite(parsed) && parsed > cursor) cursor = parsed
            }
            try {
              applySnapshot(JSON.parse(frame.data) as AgentStreamResponse)
              if (state.error !== null) emit({ error: null })
            } catch {
              // 坏帧丢弃，等下一帧
            }
          }
        }
      } catch {
        if (signal.aborted || !running) return
        failures += 1
        if (failures < SSE_MAX_FAILURES) await sleep(retryMs * failures)
      }
    }
    if (!signal.aborted && running) {
      emit({ degraded: true })
      ensurePolling()
    }
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => state,
    start: () => {
      if (running) return
      running = true
      controller = new AbortController()
      void runSse(controller.signal)
      void pull() // 首屏打底（不等 SSE 首帧）
    },
    dispose: () => {
      running = false
      controller?.abort()
      controller = null
      if (pollTimer) clearInterval(pollTimer)
      pollTimer = null
    },
    send: async (text) => {
      const data = await api.send(courseId, phase, text)
      const messages = state.messages.some((message) => message.id === data.message.id)
        ? state.messages
        : [...state.messages, data.message]
      emit({ messages })
      await pull()
    },
    answer: async (messageId, optionIndex, note) => {
      const data = await api.answer(courseId, messageId, optionIndex, note)
      // 本地先回写 answeredIndex（其它端靠 answer 消息到达后锁定）。
      const patched = state.messages.map((message) =>
        message.id === messageId && message.role === 'question'
          ? { ...message, question: { ...message.question, answeredIndex: optionIndex } }
          : message,
      )
      const messages = patched.some((message) => message.id === data.message.id)
        ? patched
        : [...patched, data.message]
      emit({ messages, pendingQuestionId: null })
      await pull()
    },
    stopRun: async () => {
      await api.stop(courseId, phase)
      await pull()
    },
  }
}
