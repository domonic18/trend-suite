import 'server-only'
import { EventEmitter } from 'node:events'
import pg from 'pg'
import { getEnv } from '@/env'

/**
 * 统一事件后端的「到达」面（arch/08 §3）。
 *
 * 事件写入唯一单点是 insertEvent（repo），同语句 pg_notify 广播 thread_id
 * ——worker 进程落的事件经 PG LISTEN/NOTIFY 跨进程到达 web 进程；web 进程
 * 自己的写路径（发消息、回答确认卡）另走进程内直推（零延迟，不等事务提交
 * 回声）。两条传输汇进同一个 emitter，SSE 循环按「课程键 + 线程键」唤醒。
 *
 * emitter 与 LISTEN 桥一起挂 globalThis：Next HMR 重载模块时旧 emitter 不被
 * 替换——否则新旧模块各持一个 emitter，监听者挂旧的、通知发新的，永久失聪。
 */

const NOTIFY_CHANNEL = 'agent_events'
const RECONNECT_MIN_MS = 1_000
const RECONNECT_MAX_MS = 30_000

type BridgeState = {
  emitter: EventEmitter
  client: pg.Client | null
  connecting: boolean
  retryTimer: NodeJS.Timeout | null
  retryMs: number
}

const GLOBAL_KEY = '__trendAgentActivity'

function state(): BridgeState {
  const holder = globalThis as unknown as Record<string, BridgeState | undefined>
  if (!holder[GLOBAL_KEY]) {
    const emitter = new EventEmitter()
    emitter.setMaxListeners(0)
    holder[GLOBAL_KEY] = { emitter, client: null, connecting: false, retryTimer: null, retryMs: RECONNECT_MIN_MS }
  }
  return holder[GLOBAL_KEY]!
}

const courseKey = (courseId: string) => `course:${courseId}`
const threadKey = (threadId: string) => `thread:${threadId}`

/** 叫醒该课程的 SSE 循环（web 写路径：发消息、回答确认卡后调用）。 */
export function notifyCourseActivity(courseId: string): void {
  state().emitter.emit(courseKey(courseId))
}

export type ActivityArm = {
  /**
   * 等一拍：有动静立刻醒，否则到点醒。arm 与 wait 之间到达的动静被闩锁
   * （先登记后快照的窗口里事件不丢），wait 挂上即返回。
   */
  wait(ms: number): Promise<void>
  /** 本拍异常收场时撤销登记：监听器不残留，挂起的 wait 立即返回。 */
  cancel(): void
}

/**
 * 逐拍登记（每拍新建、wait/cancel 后自动撤销）：同时监听课程键（web 直推）
 * 与线程键（LISTEN 回声）；线程未建时只有课程键——线程不存在就没有 worker 事件。
 */
export function armCourseActivity(courseId: string, threadId: string | null): ActivityArm {
  const { emitter } = state()
  const keys = threadId ? [courseKey(courseId), threadKey(threadId)] : [courseKey(courseId)]
  let fired = false
  let wake: (() => void) | null = null
  let released = false
  const onActivity = (): void => {
    fired = true
    wake?.()
  }
  for (const key of keys) emitter.once(key, onActivity)
  ensureBridge()
  const release = (): void => {
    if (released) return
    released = true
    for (const key of keys) emitter.off(key, onActivity)
  }
  return {
    wait: (ms) =>
      new Promise((resolve) => {
        let settled = false
        const timer = setTimeout(finish, ms)
        function finish(): void {
          if (settled) return
          settled = true
          clearTimeout(timer)
          release()
          resolve()
        }
        wake = finish
        if (fired) finish()
      }),
    cancel: () => {
      const pending = wake
      wake = null
      release()
      pending?.()
    },
  }
}

/** 惰性启动 LISTEN 桥（首个 arm 触发）；测试环境不自动启动（与 DB 用例同一环境闸）。 */
function ensureBridge(): void {
  if (process.env.TEST_DATABASE_URL) return
  void startActivityBridge().catch(() => undefined)
}

/**
 * 启动（或复用）LISTEN 桥：独立 pg.Client（keepAlive），绝不进 db() 的
 * max-10 池——LISTEN 连接终身独占，占池等于少一条业务连接。断线由 end
 * 事件触发重连，退避 1s 起翻倍封顶 30s；桥缺席期间 SSE 退化为兜底拍，
 * 事件只延后不丢。force 仅供桥专项测试在测试环境启动。
 */
export async function startActivityBridge(opts: { force?: boolean } = {}): Promise<void> {
  if (process.env.TEST_DATABASE_URL && !opts.force) return
  await connect(state())
}

async function connect(b: BridgeState): Promise<void> {
  if (b.client || b.connecting) return
  b.connecting = true
  let client: pg.Client | null = null
  try {
    client = new pg.Client({ connectionString: getEnv().DATABASE_URL, keepAlive: true })
    await client.connect()
    client.on('notification', (msg) => {
      if (msg.channel === NOTIFY_CHANNEL && msg.payload) {
        b.emitter.emit(threadKey(msg.payload))
      }
    })
    // error 必须挂（EventEmitter 无监听的 error 会炸进程）；恢复走 end → 重连。
    client.on('error', () => undefined)
    client.on('end', () => onDrop(b, client))
    await client.query(`LISTEN ${NOTIFY_CHANNEL}`)
    b.client = client
    b.retryMs = RECONNECT_MIN_MS
  } catch {
    if (client) await safeEnd(client)
    scheduleReconnect(b)
  } finally {
    b.connecting = false
  }
}

function onDrop(b: BridgeState, client: pg.Client | null): void {
  // 过期连接的回声（已被关闭或替换）不再触发重连。
  if (b.client !== client) return
  b.client = null
  scheduleReconnect(b)
}

function scheduleReconnect(b: BridgeState): void {
  if (b.retryTimer) return
  const waitMs = b.retryMs
  b.retryMs = Math.min(b.retryMs * 2, RECONNECT_MAX_MS)
  b.retryTimer = setTimeout(() => {
    b.retryTimer = null
    void connect(b)
  }, waitMs)
  // 重连是尽力而为：不该独自撑住进程退出。
  b.retryTimer.unref()
}

/** 关停桥（测试收尾用）：停重连、断连接；之后仍可再次 force 启动。 */
export async function closeActivityBridge(): Promise<void> {
  const b = state()
  if (b.retryTimer) {
    clearTimeout(b.retryTimer)
    b.retryTimer = null
  }
  const client = b.client
  b.client = null
  b.retryMs = RECONNECT_MIN_MS
  if (client) await safeEnd(client)
}

async function safeEnd(client: pg.Client): Promise<void> {
  try {
    await client.end()
  } catch {
    // 连接从未建立/已断：end 无事可做
  }
}
