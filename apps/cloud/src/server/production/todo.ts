import 'server-only'
import { insertMessage } from '@/server/agent-chat/repo'
import { sectionProductCounts, type SectionRow } from './repo'

/**
 * 制作清单的引擎托管（arch/08 §6）：不经模型——七道固定工序就是节 Agent 的产物
 * 工具序列，工具发起翻 doing、落库成功翻 done；状态有变化才写一份新 todo 消息
 * （前端渲染线程内最新一份，旧份折叠）。
 *
 * 重试续跑不倒退：seed 按产物现状回填，已落库的工序直接 done——上轮写好的正文
 * 不会在新清单里变回「待办」。清单只是呈现，写失败静默（下一道工序再写）。
 */

const STEPS = ['选定案例股', '拉取行情', '绘制图示', '生成回放课件', '撰写正文', '生成课件', '收尾自检'] as const

/** 产物工具 → 托管工序下标（行情同步是案例股落库后的确定性副作用，两步一起翻）。 */
const TOOL_STEPS: Record<string, readonly number[]> = {
  write_case_stocks: [0, 1],
  write_figure_spec: [2],
  write_replay_widget: [3],
  write_section_draft: [4],
  write_widgets: [5],
  submit_review: [6],
}

export class SectionTodoTracker {
  private readonly statuses: ('pending' | 'doing' | 'done')[]

  constructor(
    private readonly threadId: string,
    private readonly sectionTitle: string,
  ) {
    this.statuses = STEPS.map(() => 'pending' as const)
  }

  /** 节起跑：按产物现状回填（重试续跑不倒退），写一份初始清单。 */
  async seed(section: SectionRow): Promise<void> {
    try {
      const counts = await sectionProductCounts(section.course_id, section.section_id)
      if (counts.caseStocks >= 2) {
        this.statuses[0] = 'done'
        this.statuses[1] = 'done'
      }
      if (counts.figures >= 1) this.statuses[2] = 'done'
      if (counts.replayWidgets >= 1) this.statuses[3] = 'done'
      if (section.body_status === 'draft') this.statuses[4] = 'done'
      if (counts.widgets >= 1) this.statuses[5] = 'done'
      await this.write()
    } catch {
      // 清单只是呈现，回填失败按全 pending 起步即可
    }
  }

  /** 工具已发起：映射工序翻 doing。 */
  async start(tool: string): Promise<void> {
    if (this.flip(tool, 'doing')) await this.write()
  }

  /** 工具落库成功：映射工序翻 done（被拒不算，发起时的 doing 保留）。 */
  async done(tool: string): Promise<void> {
    if (this.flip(tool, 'done')) await this.write()
  }

  private flip(tool: string, status: 'pending' | 'doing' | 'done'): boolean {
    const steps = TOOL_STEPS[tool]
    if (!steps) return false
    let changed = false
    for (const index of steps) {
      if (this.statuses[index] !== status) {
        this.statuses[index] = status
        changed = true
      }
    }
    return changed
  }

  private async write(): Promise<void> {
    try {
      await insertMessage(this.threadId, 'todo', {
        title: `${this.sectionTitle} · 制作清单`,
        items: STEPS.map((step, index) => ({ content: step, status: this.statuses[index] })),
      })
    } catch {
      // 呈现层失败不影响生产
    }
  }
}
