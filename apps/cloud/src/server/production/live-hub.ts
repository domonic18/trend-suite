import 'server-only'
import { type AgentLiveToolView, type AgentToolOp } from '@trend-suite/contracts'
import {
  clearLiveTurn,
  LIVE_HEARTBEAT_MS,
  productionLiveKey,
  writeLiveTurn,
  type LiveTurnState,
} from '@/server/agent-runtime/live'

/**
 * 并行节的「进行中」合并发布（arch/08 §2 + §4.2）。
 *
 * agent_live_turns 每线程一行，而节间并行最多 3 节同跑——不能让三节互踩一行。
 * 生产期的 live 写独立行键 `${threadId}#production`，hub 把各节分段合并成一行：
 * 正文/思考按节分段（段首【节名】），工具行自带 sectionTitle 字段（行上分辨归属）。
 * 方案期对话的 LiveTurnPublisher 仍写自己的行；SSE 快照把两行合并推给浏览器——
 * 教师制作中提问时，Agent 的回答与生产工具行同屏。
 *
 * 单 worker 进程内每轮 job 一个 hub（mapPool 串行取节，单写者无竞态）；
 * live 只是呈现、不参与业务判定，写失败静默（下一拍会再写）。
 * 心跳：open 期间每 LIVE_HEARTBEAT_MS 强制写一次——行情读回等长工具执行期间
 * 没有新分片，不补这一下活性判据会误判「已中断」。
 */

type Segment = {
  title: string
  text: string
  thinking: string
  tools: AgentLiveToolView[]
}

/** 单节的 live 子流：引擎在 streamEvents 循环里喂它，hub 负责合并与节流落库。 */
export type SectionLiveSink = {
  addText(chunk: string): void
  addThinking(chunk: string): void
  startTool(callId: string, name: string, label: string, op: AgentToolOp, argsSummary: string): void
  endTool(callId: string, status: 'ok' | 'err', latencyMs: number): void
}

export class SectionLiveHub {
  private segments = new Map<string, Segment>()
  /** 工具 run_id → 所在节与下标（结束事件按 run_id 配对；run_id 是全局唯一 UUID）。 */
  private toolIndex = new Map<string, { sectionId: string; index: number }>()
  private threadId: string | null = null
  private lastFlush = 0
  private dirty = false
  private heartbeat: NodeJS.Timeout | null = null

  /** 绑定课程线程（无 open 线程时 hub 保持惰性——live 缺席不影响任何业务）。 */
  bind(threadId: string | null): void {
    this.threadId = threadId
  }

  /** 开启写心跳（runner 整轮起跑时调；clear 时停）。 */
  startHeartbeat(): void {
    if (this.heartbeat) return
    this.heartbeat = setInterval(() => {
      void this.touch()
    }, LIVE_HEARTBEAT_MS)
    this.heartbeat.unref()
  }

  sink(sectionId: string, title: string): SectionLiveSink {
    let segment = this.segments.get(sectionId)
    if (!segment) {
      segment = { title, text: '', thinking: '', tools: [] }
      this.segments.set(sectionId, segment)
      this.dirty = true
    }
    const current = segment
    return {
      addText: (chunk: string) => {
        if (chunk.length === 0) return
        current.text += chunk
        this.dirty = true
      },
      addThinking: (chunk: string) => {
        if (chunk.length === 0) return
        current.thinking += chunk
        this.dirty = true
      },
      startTool: (callId: string, name: string, label: string, op: AgentToolOp, argsSummary: string) => {
        this.toolIndex.set(callId, { sectionId, index: current.tools.length })
        current.tools.push({
          callId,
          name,
          label,
          op,
          argsSummary: argsSummary || null,
          status: 'running',
          durationMs: null,
          sectionTitle: title,
        })
        this.dirty = true
      },
      endTool: (callId: string, status: 'ok' | 'err', latencyMs: number) => {
        const loc = this.toolIndex.get(callId)
        if (!loc) return
        this.toolIndex.delete(callId)
        const target = this.segments.get(loc.sectionId)?.tools[loc.index]
        if (!target) return
        this.segments.get(loc.sectionId)!.tools[loc.index] = { ...target, durationMs: latencyMs, status }
        this.dirty = true
      },
    }
  }

  /** 节收口：摘除分段；没有活动节时清行（合并结果为空，留着只会闪心跳）。 */
  async remove(sectionId: string): Promise<void> {
    if (!this.segments.delete(sectionId)) return
    this.dirty = true
    await this.flush()
    if (this.segments.size === 0 && this.threadId) {
      await clearLiveTurn(productionLiveKey(this.threadId)).catch(() => undefined)
    }
  }

  /** 整轮收口（runner finally）：清段清行停心跳，防重试路径漏摘。 */
  async clear(): Promise<void> {
    this.segments.clear()
    this.toolIndex.clear()
    this.dirty = false
    if (this.heartbeat) {
      clearInterval(this.heartbeat)
      this.heartbeat = null
    }
    if (this.threadId) {
      await clearLiveTurn(productionLiveKey(this.threadId)).catch(() => undefined)
    }
  }

  /** 节流写（150ms 一拍，与对话侧 LiveTurnPublisher 同节奏）。 */
  async tick(): Promise<void> {
    if (!this.dirty) return
    if (Date.now() - this.lastFlush < 150) return
    await this.flush()
  }

  /** 强制写一次（迭代持久化前后用：让前端先看到最新分段）。
      写失败回置 dirty——收口的最后一拍被吞的话，尾部内容就静默丢了
      （心跳只刷 updated_at，不保证补写内容）。 */
  async flush(): Promise<void> {
    if (!this.dirty) return
    this.dirty = false
    if (!(await this.write())) this.dirty = true
  }

  /** 心跳写：内容没变也写（只刷 updated_at）；没有活动节时不写。 */
  private async touch(): Promise<void> {
    if (this.segments.size === 0) return
    this.lastFlush = Date.now()
    await this.write()
  }

  private async write(): Promise<boolean> {
    if (!this.threadId || this.segments.size === 0) return true
    this.lastFlush = Date.now()
    const parts = [...this.segments.values()]
    const state: LiveTurnState = {
      text: parts
        .map((part) => (part.text.trim().length > 0 ? `【${part.title}】${part.text}` : ''))
        .filter(Boolean)
        .join('\n\n'),
      thinking: parts
        .map((part) => (part.thinking.trim().length > 0 ? `【${part.title}】${part.thinking}` : ''))
        .filter(Boolean)
        .join('\n\n'),
      tools: parts.flatMap((part) => part.tools),
    }
    try {
      // 契约上限裁剪在 writeLiveTurn 的 normalize 里做（单一执行点）。
      await writeLiveTurn(productionLiveKey(this.threadId), state)
      return true
    } catch (err) {
      // 写失败不拖垮生产，但必须留痕：flush 侧回置 dirty 待下一拍重试。
      console.error('[live-hub] live 行写入失败（已回置 dirty，下一拍重试）', err)
      return false
    }
  }
}
