import { planSkeletonView, type StudentCourseOutline } from '@trend-suite/contracts'

type Chapter = StudentCourseOutline['chapters'][number]
/** 目录里的节不含学习进度（completed / positionMs 由目录接口按学员合并）。 */
export type OutlineSection = Omit<Chapter['sections'][number], 'completed' | 'positionMs'>
export type OutlineChapter = Omit<Chapter, 'sections'> & { sections: OutlineSection[] }
export type OutlineChapters = OutlineChapter[]

/**
 * 已批准方案骨架 → 学员目录的章节树（章与节的 order 都是章内位置、1 起）。
 * 目录与节详情共用：对外「节号」只在这里算一次；sections.sort_order 是课程全局 0 起的排序键，
 * 不是节号，任何对外的 order 都不得直接取它。骨架缺失或不符合契约 → null，由调用方决定回退。
 */
export function outlineChapters(skeleton: unknown): OutlineChapters | null {
  const parsed = planSkeletonView.safeParse(skeleton)
  if (!parsed.success) return null
  const nodes = parsed.data.nodes
  return nodes
    .filter((node) => node.level === 1)
    .map((chapter, index) => ({
      id: chapter.id,
      title: chapter.title,
      order: index + 1,
      sections: nodes
        .filter((node) => node.level === 2 && node.parentId === chapter.id)
        .map((section, sIndex) => ({
          id: section.id,
          title: section.title,
          order: sIndex + 1,
        })),
    }))
}

/** 节在章内的展示序号（1 起）；骨架缺失或节不在骨架里时回退课程全局 sort_order + 1。 */
export function sectionOrderOf(
  chapters: OutlineChapters | null,
  sectionId: string,
  sortOrder: number,
): number {
  for (const chapter of chapters ?? []) {
    const found = chapter.sections.find((section) => section.id === sectionId)
    if (found !== undefined) return found.order
  }
  return sortOrder + 1
}
