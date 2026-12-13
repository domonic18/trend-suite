import 'server-only'
import { AGENT_EVENT_KIND, buildOutlineTree, type AgentPlanItemState } from '@trend-suite/contracts'
import { insertEvent } from '@/server/agent-runtime/repo'
import { resolveCourseOutline } from '@/server/content/plans/outline'
import { findCoursePlanInput } from '@/server/content/plans/repo'
import type { SectionRow } from './repo'

/** 课程级总计划条目 id：与节稳定一一对应（run_id = null 时按此寻址）。 */
export function planItemIdOf(sectionId: string): string {
  return `section-${sectionId}`
}

/**
 * 总计划条目（plan-board 单测的纯函数入口）：按课程目录顺序排列并以章名分组——
 * 节标题是章内序号（「1. …」「2. …」各章重新起编），脱离章读不懂；目录覆盖不到的
 * 节（演示课直插的节号等）按播种序排在树后、不分组。
 */
export function coursePlanItemsOf(
  sections: SectionRow[],
  outlineNodes: readonly { id: string; level: number; parentId: string | null; title: string }[],
): { id: string; label: string; group: string | null }[] {
  const sectionByNodeId = new Map(sections.map((section) => [section.section_id, section]))
  const items: { id: string; label: string; group: string | null }[] = []
  for (const { chapter, lessons } of buildOutlineTree(outlineNodes).chapters) {
    for (const lesson of lessons) {
      const section = sectionByNodeId.get(lesson.id)
      if (!section) continue
      sectionByNodeId.delete(lesson.id)
      items.push({ id: planItemIdOf(section.section_id), label: section.title, group: chapter.title })
    }
  }
  for (const section of sections) {
    if (!sectionByNodeId.has(section.section_id)) continue
    items.push({ id: planItemIdOf(section.section_id), label: section.title, group: null })
  }
  return items
}

/**
 * 制作轮起点写入课程级总执行计划（run_id = null，引擎确定性维护）。
 * 新一轮按全量节整单覆盖写，并同步补齐已完成/已挂起节的状态——
 * 前端原位替换成同一张总计划卡，总计划反映全课累计进度。
 */
export async function openCoursePlan(threadId: string, courseId: string, sections: SectionRow[]): Promise<void> {
  if (sections.length === 0) return
  try {
    const planInput = await findCoursePlanInput(courseId)
    const outlineNodes =
      resolveCourseOutline(planInput ?? { outline_text: null, outline: null })?.nodes ?? []
    await insertEvent(
      threadId,
      AGENT_EVENT_KIND.plan,
      { title: null, items: coursePlanItemsOf(sections, outlineNodes) },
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
