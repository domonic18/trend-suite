import 'server-only'
import { AGENT_EVENT_KIND } from '@trend-suite/contracts'
import { insertEvent } from '@/server/agent-chat/repo'
import { sectionProductCounts, type SectionRow } from './repo'

/**
 * 制作清单的引擎托管（arch/08 §4.2）：不经模型——七道固定工序就是节 Agent 的产物
 * 工具序列。节起跑先写 `plan` 事件（先于任何工具事件），工具发起翻 active、落库
 * 成功翻 done——清单的勾选状态由 plan ⊕ plan_item 推导，前端不另造状态。
 *
 * 重试续跑不倒退：seed 按产物现状回填，已落库的工序直接 done——上轮写好的正文
 * 不会在新清单里变回「待办」。清单只是呈现，写失败静默（不影响生产）。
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

export class SectionPlanTracker {
  private readonly statuses: ('pending' | 'doing' | 'done' | 'skipped')[] = STEPS.map(() => 'pending')

  constructor(
    private readonly threadId: string,
    private readonly runId: string,
    private readonly sectionTitle: string,
  ) {}

  /** 节起跑：plan 事件落在任何工具事件之前；按产物现状回填已完成项。 */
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
    } catch {
      // 回填失败按全 pending 起步即可（清单只是呈现）
    }
    await insertEvent(
      this.threadId,
      AGENT_EVENT_KIND.plan,
      {
        title: `${this.sectionTitle} · 制作清单`,
        items: STEPS.map((step, index) => ({ id: `item-${index}`, label: step })),
      },
      { runId: this.runId },
    ).catch(() => undefined)
    for (const [index, status] of this.statuses.entries()) {
      if (status === 'done') await this.emit(index, 'done')
    }
  }

  /** 工具已发起：映射工序翻 active。 */
  async start(tool: string): Promise<void> {
    await this.flip(tool, 'doing')
  }

  /** 工具落库成功：映射工序翻 done（被拒不算，发起时的 active 保留）。 */
  async done(tool: string): Promise<void> {
    await this.flip(tool, 'done')
  }

  /** 工具降级跳过（SKIPPED，如行情源不可用无回放课件）：翻 skipped——降级不是完成。 */
  async skip(tool: string): Promise<void> {
    await this.flip(tool, 'skipped')
  }

  private async flip(tool: string, status: 'doing' | 'done' | 'skipped'): Promise<void> {
    const steps = TOOL_STEPS[tool]
    if (!steps) return
    for (const index of steps) {
      if (this.statuses[index] === status) continue
      this.statuses[index] = status
      await this.emit(index, status === 'doing' ? 'active' : status)
    }
  }

  private async emit(index: number, state: 'active' | 'done' | 'skipped'): Promise<void> {
    await insertEvent(
      this.threadId,
      AGENT_EVENT_KIND.planItem,
      { itemId: `item-${index}`, state },
      { runId: this.runId },
    ).catch(() => undefined)
  }
}
