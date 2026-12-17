import type {
  AgentEventView,
  AgentLiveTurnView,
  AgentPhase,
  AgentStreamResponse,
  AnswerQuestionResponse,
  SendMessageResponse,
  StopAgentRunResponse,
} from '@trend-suite/contracts'
import { splitSseFrames } from './sse'

/**
 * 对话流控制器（arch/08 v9 §3）：SSE 事件流主通道（fetch 流式读取 + 帧解析），
 * 断流自动重连；连续失败 3 次永久降级轮询。
 *
 * transcript 单源：状态就是事件列表（events）+ 活性（服务端算 alive）+
 * 待答卡（pendingAskId）+ live 覆盖层。界面由 fold(events) ⊕ live 推导。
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
  events: AgentEventView[]
  /** 活性（服务端算：run_started 无 run_ended 且事件新鲜度 < 5s）。 */
  alive: boolean
  /** 最新未答 ask 的 id；有值时界面渲染统一确认。 */
  pendingAskId: string | null
  /** 本轮「进行中」覆盖层（流式正文/思考/在途工具行）；无在途轮次时为 null。 */
  live: AgentLiveTurnView | null
  error: string | null
  degraded: boolean
  /** 最新事件 seq——右栏以它作 refreshKey 联动重取。 */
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
    askId: string,
    optionIndex: number,
    note?: string,
  ) => Promise<AnswerQuestionResponse>
  stop: (courseId: string, phase: AgentPhase) => Promise<StopAgentRunResponse>
}

export type AgentStreamCore = {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => AgentStreamState
  start: () => void
  dispose: () => void
  send: (text: string) => Promise<void>
  answer: (askId: string, optionIndex: number, note?: string) => Promise<void>
  /** 返回服务端是否真的停了东西：false = 两条车道都没有在途任务，UI 据此给说明。 */
  stopRun: () => Promise<boolean>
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
    events: [],
    alive: false,
    pendingAskId: null,
    live: null,
    error: null,
    degraded: false,
    lastSeq: 0,
  }
  const listeners = new Set<() => void>()
  /**
   * 增量游标：已消费到的事件 seq。两条通道带的是同一个值——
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

  /** 合并一次快照：去重按事件 id，排序按 seq；无变化不惊动订阅者。 */
  const applySnapshot = (data: AgentStreamResponse) => {
    if (data.cursor > cursor) cursor = data.cursor
    const seen = new Set(state.events.map((event) => event.id))
    const fresh = data.events.filter((event) => !seen.has(event.id))
    // live 单独变化也要 emit：流式正文只改 live、不改事件——
    // 这里若提前返回，界面就停在「Working」不动了。
    const live = data.live ?? null
    const liveChanged = live !== state.live
    if (fresh.length === 0) {
      if (
        data.alive === state.alive &&
        data.pendingAskId === state.pendingAskId &&
        !liveChanged
      ) {
        return
      }
      emit({ alive: data.alive, pendingAskId: data.pendingAskId, live })
      return
    }
    const events = [...state.events, ...fresh].sort((a, b) => a.seq - b.seq)
    emit({
      events,
      alive: data.alive,
      pendingAskId: data.pendingAskId,
      live,
      lastSeq: events.reduce((max, event) => Math.max(max, event.seq), 0),
    })
  }

  /** 本地追加一条事件（发送 / 回答的落库回显）；排序按 seq。 */
  const appendEvent = (event: AgentEventView) => {
    if (state.events.some((known) => known.id === event.id)) return
    const events = [...state.events, event].sort((a, b) => a.seq - b.seq)
    emit({ events, lastSeq: events.reduce((max, item) => Math.max(max, item.seq), 0) })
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
              // 帧 id 与快照 cursor 同口径（事件 seq）：坏帧丢了也不至于重连倒退。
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
      appendEvent(data.event)
      await pull()
    },
    answer: async (askId, optionIndex, note) => {
      const data = await api.answer(courseId, askId, optionIndex, note)
      // 本地先落 answer 事件（回指锁卡），其它端靠事件到达后锁定。
      appendEvent(data.event)
      emit({ pendingAskId: null })
      await pull()
    },
    stopRun: async () => {
      const data = await api.stop(courseId, phase)
      await pull()
      return data.stopped
    },
  }
}
