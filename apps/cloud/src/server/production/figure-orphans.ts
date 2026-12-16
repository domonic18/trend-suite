import 'server-only'
import { DSL_VERSION } from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import * as textbookRepo from '@/server/content/textbook/repo'
import * as widgetsRepo from '@/server/content/widgets/repo'

/**
 * 孤儿图检查（arch/05 §6）：图示落库后没人引用就是凑数——正文 :::figure 与课件
 * （image-juxtaposition 两侧）是仅有的两个引用面。判定是确定性的（不耗模型）：
 * submit_review 先软评审提醒一次（引用或删除），critic 快照带 referenced 标记、
 * 量表按凑数图扣分——不是完整性硬门禁，绝不因孤儿图挂节。
 * 删除永不删空：评审硬校验要求每节 ≥1 张图，全删会让下一次 submit_review 硬拒绝
 * 白烧熔断次数——删光时保住清单第一张（kept 报回给模型）。
 */

/** 正文 :::figure 与课件（image-juxtaposition 两侧）引用到的 figureId 集。 */
export function collectFigureRefs(input: {
  body: string | null
  dslVersion: number | null
  widgets: { type: string; spec: Record<string, unknown> }[]
}): Set<string> {
  const refs = new Set<string>()
  if (input.body !== null) {
    try {
      const ast = parseDsl(input.body, input.dslVersion ?? DSL_VERSION)
      for (const segment of ast.segments) {
        if (segment.type !== 'block' || segment.block.directive !== 'figure') continue
        const figureId = segment.block.attrs.figureId
        if (typeof figureId === 'string' && figureId.length > 0) refs.add(figureId)
      }
    } catch {
      // 解析不了的正文按无引用：评审链路里正文必已过校验，这里只是不炸的兜底。
    }
  }
  for (const widget of input.widgets) {
    if (widget.type !== 'image-juxtaposition') continue
    for (const side of [widget.spec.left, widget.spec.right]) {
      if (side !== null && typeof side === 'object' && 'figureId' in side) {
        const figureId = (side as { figureId?: unknown }).figureId
        if (typeof figureId === 'string') refs.add(figureId)
      }
    }
  }
  return refs
}

async function loadSectionFigureState(courseId: string, sectionId: string) {
  const [rows, content, widgets] = await Promise.all([
    textbookRepo.listFigures(courseId, sectionId),
    textbookRepo.findSectionContent(courseId, sectionId),
    widgetsRepo.listWidgets(courseId, sectionId),
  ])
  const refs = collectFigureRefs({
    body: content?.body ?? null,
    dslVersion: content?.dsl_version ?? null,
    widgets: widgets.map((row) => ({ type: row.type, spec: row.spec })),
  })
  return { rows, refs }
}

/** 已落库但未被正文 / 课件引用的图示（凑数图的确定性判定）。 */
export async function listOrphanFigures(courseId: string, sectionId: string): Promise<textbookRepo.FigureRow[]> {
  const { rows, refs } = await loadSectionFigureState(courseId, sectionId)
  return rows.filter((row) => !refs.has(row.id))
}

/**
 * 删除本节用不上的图示：只能删未被引用的——删了被引用的图会让已落库正文悬空。
 * 不存在的 id 原样报告（模型可能拿着 list_figures 的旧快照重交，不算错）。
 */
export async function dropSectionFigures(input: {
  courseId: string
  sectionId: string
  figureIds: string[]
}): Promise<{ deleted: number; blocked: string[]; unknown: string[]; kept: string | null }> {
  const { rows, refs } = await loadSectionFigureState(input.courseId, input.sectionId)
  const owned = new Set(rows.map((row) => row.id))
  const blocked = input.figureIds.filter((id) => refs.has(id))
  const unknown = input.figureIds.filter((id) => !owned.has(id))
  const deletable = [...new Set(input.figureIds)].filter((id) => owned.has(id) && !refs.has(id))
  // 评审硬校验要求每节 ≥1 张图：删光会让下一次 submit_review 硬拒绝、白烧熔断——
  // 全删时保住清单第一张（kept 报回模型，不是 blocked：它没被引用，纯粹是保底）。
  let kept: string | null = null
  if (deletable.length > 0 && deletable.length === rows.length) {
    kept = deletable.shift() ?? null
  }
  const deleted =
    deletable.length > 0
      ? await textbookRepo.deleteFiguresByIds(input.courseId, input.sectionId, deletable)
      : 0
  return { deleted, blocked, unknown, kept }
}
