import type { PlanSectionNodeView } from '@trend-suite/contracts'

/**
 * 每个节点底下有多少节（自己 + 所有后代）。
 * 章在树里显示「N 节」，教师一眼看出这一章有多厚。
 */
export function descendantLessonCounts(
  nodes: PlanSectionNodeView[],
): Map<string, number> {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const children = new Map<string, string[]>()
  for (const node of nodes) {
    if (!node.parentId) continue
    const list = children.get(node.parentId) ?? []
    list.push(node.id)
    children.set(node.parentId, list)
  }
  const counts = new Map<string, number>()
  const resolve = (nodeId: string): number => {
    const cached = counts.get(nodeId)
    if (cached !== undefined) return cached
    const node = byId.get(nodeId)
    let total = node?.level === 2 ? 1 : 0
    for (const childId of children.get(nodeId) ?? []) total += resolve(childId)
    counts.set(nodeId, total)
    return total
  }
  for (const node of nodes) resolve(node.id)
  return counts
}

/** 拖拽落点 → move_node 微调参数（同层重排 / 跨父换挂靠）。 */
export type DragMoveRequest = {
  nodeId: string
  newParentId: string | null
  position: number
}

/**
 * 拖拽落点 → 结构化移动参数：落点必与拖拽节点**同层**（节拖到节上、章拖到章上），
 * 目标父 = 落点的父，位置 = 落点在原同级里的序——与服务端的插入位语义一致
 * （摘出后插到该序：向下拖落在落点后、向上拖落在落点前）。
 * 非法落点（跨层、无父的节）返回 null——前端回弹、不发请求；服务端的
 * 层级校验与「不能搬空父节点」仍是最终守门（400 会带说明）。
 */
export function dragMoveRequest(
  activeId: string,
  overId: string,
  nodes: PlanSectionNodeView[],
): DragMoveRequest | null {
  const active = nodes.find((node) => node.id === activeId)
  const over = nodes.find((node) => node.id === overId)
  if (!active || !over || active.id === over.id) return null
  if (active.level !== over.level) return null
  // 节必须挂章：落点在顶级（骨架异常的孤儿行）没有合法挂靠。
  if (active.level === 2 && !over.parentId) return null
  const siblings = nodes.filter(
    (node) => node.parentId === over.parentId && node.level === over.level,
  )
  const position = siblings.findIndex((node) => node.id === over.id)
  if (position < 0) return null
  return { nodeId: active.id, newParentId: over.parentId, position }
}