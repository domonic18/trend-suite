import 'server-only'
import type { AgentToolEventView } from '@trend-suite/contracts'
import { clearLiveTurn, productionLiveKey, writeLiveTurn, type LiveTurnState } from '@/server/agent-chat/live'

/**
 * 并行节的「进行中」合并发布（arch/08 §3 + §6）。
 *
 * agent_live_turns 每线程一行，而节间并行最多 3 节同跑——不能让三节互踩一行。
 * 生产期的 live 写独立行键 `${threadId}#production`，hub 把各节分段合并成一行：
 * 正文/思考按节分段（段首【节名】），工具行按节拼接（argsSummary 前缀节名）。
 * 方案期对话的 LiveTurnPublisher 仍写自己的行；SSE 快照把两行合并推给浏览器——
 * 教师制作中提问时，Agent 的回答与生产工具行同屏。
 *
 * 单 worker 进程内每轮 job 一个 hub（mapPool 串行取节，单写者无竞态）；
 * live 只是呈现、不参与业务判定，写失败静默（下一拍会再写）。
 */

type Segment = {
  title: string
  text: string
  thinking: string
  tools: AgentToolEventView[]
}

/** 单节的 live 子流：引擎在 streamEvents 循环里喂它，hub 负责合并与节流落库。 */
export type SectionLiveSink = {
  addText(chunk: string): void
  addThinking(chunk: string): void
  startTool(runId: string, name: string, argsSummary: string): void
  endTool(runId: string, status: 'ok' | 'err', latencyMs: number): void
}

export class SectionLiveHub {
  private segments = new Map<string, Segment>()
  /** 工具 run_id → 所在节与下标（结束事件按 run_id 配对；run_id 是全局唯一 UUID）。 */
  private toolIndex = new Map<string, { sectionId: string; index: number }>()
  private threadId: string | null = null
  private lastFlush = 0
  private dirty = false

  /** 绑定课程线程（无 open 线程时 hub 保持惰性——live 缺席不影响任何业务）。 */
  bind(threadId: string | null): void {
    this.threadId = threadId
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
      startTool: (runId: string, name: string, argsSummary: string) => {
        const row: AgentToolEventView = {
          name,
          // 教师视角的「参数」其实是节：并行节的工具行靠前缀分辨归属。
          argsSummary: argsSummary ? `${title} · ${argsSummary}` : title,
          latencyMs: null,
          status: 'running',
        }
        this.toolIndex.set(runId, { sectionId, index: current.tools.length })
        current.tools.push(row)
        this.dirty = true
      },
      endTool: (runId: string, status: 'ok' | 'err', latencyMs: number) => {
        const loc = this.toolIndex.get(runId)
        if (!loc) return
        const target = this.segments.get(loc.sectionId)?.tools[loc.index]
        if (!target) return
        this.segments.get(loc.sectionId)!.tools[loc.index] = { ...target, latencyMs, status }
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

  /** 整轮收口（runner finally）：清段清行，防重试路径漏摘。 */
  async clear(): Promise<void> {
    this.segments.clear()
    this.toolIndex.clear()
    this.dirty = false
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

  /** 强制写一次（迭代持久化前后用：让前端先看到最新分段）。 */
  async flush(): Promise<void> {
    if (!this.dirty || !this.threadId || this.segments.size === 0) {
      this.dirty = false
      return
    }
    this.dirty = false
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
      await writeLiveTurn(productionLiveKey(this.threadId), state)
    } catch {
      // 写失败不拖垮生产：下一拍会再写。
    }
  }
}
