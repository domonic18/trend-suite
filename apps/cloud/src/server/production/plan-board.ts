import 'server-only'
import { AGENT_EVENT_KIND, type AgentPlanItemState } from '@trend-suite/contracts'
import { insertEvent } from '@/server/agent-runtime/repo'
import type { SectionRow } from './repo'

/** 课程级总计划条目 id：与节稳定一一对应（run_id = null 时按此寻址）。 */
export function planItemIdOf(sectionId: string): string {
  return `section-${sectionId}`
}

/**
 * 制作轮起点写入课程级总执行计划（run_id = null，引擎确定性维护）。
 * 新一轮按全量节整单覆盖写，并同步补齐已完成/已挂起节的状态——
 * 前端原位替换成同一张总计划卡，总计划反映全课累计进度。
 */
export async function openCoursePlan(threadId: string, sections: SectionRow[]): Promise<void> {
  if (sections.length === 0) return
  try {
    await insertEvent(
      threadId,
      AGENT_EVENT_KIND.plan,
      {
        title: null,
        items: sections.map((section) => ({
          id: planItemIdOf(section.section_id),
          label: section.title,
        })),
      },
      { runId: null },
    )
    for (const section of sections) {
      const state: AgentPlanItemState | null =
        section.status === 'complete'
          ? 'done'
          : section.run_status === 'suspended'
            ? 'suspended'
            : null
      if (!state) continue
      await insertEvent(
        threadId,
        AGENT_EVENT_KIND.planItem,
        { itemId: planItemIdOf(section.section_id), state },
        { runId: null },
      )
    }
  } catch {
    // 过程可见不参与业务判定：事件写失败不阻断生产主流程。
  }
}

/** 单节翻态：节轮起止 / 挂起 / 停止 / 崩溃重认领时由引擎确定性写入。 */
export async function markCoursePlanItem(
  threadId: string,
  sectionId: string,
  state: AgentPlanItemState,
): Promise<void> {
  await insertEvent(
    threadId,
    AGENT_EVENT_KIND.planItem,
    { itemId: planItemIdOf(sectionId), state },
    { runId: null },
  ).catch(() => undefined)
}
