import 'server-only'
import { agentLimits, type AgentLiveTurnView, type AgentToolEventView } from '@trend-suite/contracts'
import { query, queryOne } from '@/server/lib/db'

/**
 * 「进行中」轮次的跨进程运输（arch/08 §3）。
 *
 * Agent 跑在队列 worker 里，SSE 端点在 web 进程——两者不共享内存。
 * worker 边跑边把本轮已产出的正文/思考/工具调用写进 `agent_live_turns`
 * 这一行（每线程一行累积态），web 每 300ms 读一次快照推给浏览器。
 * 轮次结束后 worker 删掉这一行，最终 assistant 消息落库即取代它。
 *
 * 累积态而非增量日志：正文是累积值，前端整段替换即可，不必再引一个游标。
 */

/** 过期判定：worker 崩溃会留下脏行，超期未更新就不再呈现（当 null）。 */
export const LIVE_TTL_MS = 30_000

export type LiveTurnState = {
  /** 已产出的正文（累积）。 */
  text: string
  /** 已产出的思考过程（累积）。 */
  thinking: string
  /** 已发起的工具调用（进行中为 'running'）。 */
  tools: AgentToolEventView[]
}

/** 写路径按契约上限裁剪：live 行要能被前端整段读出来，不能超上限。 */
function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value
}

function normalize(state: LiveTurnState): LiveTurnState {
  return {
    text: clip(state.text, agentLimits.assistantText),
    thinking: clip(state.thinking, agentLimits.assistantThinking),
    // 保尾不保头：节级生产一轮几十次工具调用，最新的活动才值得看。
    tools: state.tools.slice(-agentLimits.toolCount),
  }
}

/** 生产期 live 的独立行键：与方案期对话各行其是，互不覆盖（见 production/live-hub.ts）。 */
export function productionLiveKey(threadId: string): string {
  return `${threadId}#production`
}

/**
 * 合并两条 live（方案期对话行 ∪ 生产行）：正文/思考拼接、工具按到达序拼接。
 * 教师制作中提问时，Agent 的回答与生产工具行同屏；一边不存在就原样返回另一边。
 */
export function mergeLiveTurns(
  a: AgentLiveTurnView | null,
  b: AgentLiveTurnView | null,
): AgentLiveTurnView | null {
  if (!a) return b
  if (!b) return a
  const join = (x: string, y: string) => (x && y ? `${x}\n\n${y}` : x || y)
  return {
    text: join(a.text, b.text),
    thinking: join(a.thinking, b.thinking),
    tools: [...a.tools, ...b.tools].slice(-agentLimits.toolCount),
    updatedAt: a.updatedAt > b.updatedAt ? a.updatedAt : b.updatedAt,
  }
}

/** 写本轮进行中状态（upsert 一行）。 */
export async function writeLiveTurn(threadId: string, state: LiveTurnState): Promise<void> {
  const normalized = normalize(state)
  await query(
    `INSERT INTO agent_live_turns (thread_id, text, thinking, tools, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, now())
     ON CONFLICT (thread_id) DO UPDATE
       SET text = EXCLUDED.text,
           thinking = EXCLUDED.thinking,
           tools = EXCLUDED.tools,
           updated_at = now()`,
    [threadId, normalized.text, normalized.thinking, JSON.stringify(normalized.tools)],
  )
}

/** 读本轮进行中状态；超期（worker 崩了留脏行）视为没有。 */
export async function readLiveTurn(threadId: string): Promise<AgentLiveTurnView | null> {
  const row = await queryOne<{
    text: string
    thinking: string
    tools: AgentToolEventView[]
    updated_at: Date
  }>(
    `SELECT text, thinking, tools, updated_at FROM agent_live_turns WHERE thread_id = $1`,
    [threadId],
  )
  if (!row) return null
  const updatedAt = row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at)
  if (Date.now() - updatedAt.getTime() > LIVE_TTL_MS) return null
  return {
    text: row.text ?? '',
    thinking: row.thinking ?? '',
    tools: Array.isArray(row.tools) ? row.tools : [],
    updatedAt: updatedAt.toISOString(),
  }
}

/** 轮次收口：删掉进行中状态（最终 assistant 消息已落库，它取代这一行）。 */
export async function clearLiveTurn(threadId: string): Promise<void> {
  await query(`DELETE FROM agent_live_turns WHERE thread_id = $1`, [threadId])
}

// ---------------------------------------------------------------- 累积态发布器

/**
 * 轮次内的累积态发布器：引擎边收流事件边攒正文/思考/工具调用，
 * 按节流节奏写进 live 行。
 *
 * 节流而不是每片都写：一次模型回复能出上千片，逐片写库会把 worker 的
 * 连接池打满。150ms 一拍足够让界面看着在动。
 */
export class LiveTurnPublisher {
  private state: LiveTurnState = { text: '', thinking: '', tools: [] }
  /** 工具调用的 run_id → 在 tools 里的下标（结束事件按 run_id 配对）。 */
  private toolIndexes = new Map<string, number>()
  private lastFlush = 0
  private dirty = false
  private closed = false

  constructor(
    private readonly threadId: string,
    private readonly flushMs = 150,
  ) {}

  /** 本轮已产出的正文（累积）。 */
  get text(): string {
    return this.state.text
  }

  /** 本轮已产出的思考过程（累积）。 */
  get thinking(): string {
    return this.state.thinking
  }

  addText(chunk: string): void {
    if (chunk.length === 0) return
    this.state.text += chunk
    this.dirty = true
  }

  addThinking(chunk: string): void {
    if (chunk.length === 0) return
    this.state.thinking += chunk
    this.dirty = true
  }

  /** 工具已发起、结果未回。 */
  startTool(runId: string, name: string, argsSummary: string): void {
    const index = this.state.tools.length
    this.toolIndexes.set(runId, index)
    this.state.tools.push({ name, argsSummary, latencyMs: null, status: 'running' })
    this.dirty = true
  }

  /** 工具收口：补上耗时与状态。 */
  endTool(runId: string, status: 'ok' | 'err', latencyMs: number): void {
    const index = this.toolIndexes.get(runId)
    if (index === undefined) return
    const tool = this.state.tools[index]
    if (!tool) return
    this.state.tools[index] = { ...tool, latencyMs, status }
    this.dirty = true
  }

  /** 节流写：距上次写入不足一拍的直接跳过（返回快，不拖慢收流）。 */
  async tick(): Promise<void> {
    if (!this.dirty || this.closed) return
    if (Date.now() - this.lastFlush < this.flushMs) return
    await this.flush()
  }

  /** 强制写一次（轮次收口前用：让前端看到最后一段）。 */
  async flush(): Promise<void> {
    if (!this.dirty || this.closed) return
    this.dirty = false
    this.lastFlush = Date.now()
    try {
      await writeLiveTurn(this.threadId, this.state)
    } catch {
      // 写失败不拖垮本轮：下一拍会再写（live 只是呈现，不参与业务判定）。
    }
  }

  /** 轮次收口：先补最后一次写，再删行（最终 assistant 消息已落库，取代它）。 */
  async close(): Promise<void> {
    if (this.closed) return
    await this.flush()
    this.closed = true
    await clearLiveTurn(this.threadId).catch(() => undefined)
  }
}

