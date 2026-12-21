import 'server-only'

/**
 * source_units.extra 的单元事实解读（教学要点 / 图表类型 / 关键帧 id）。
 * 事实由理解阶段写进 extra，这里是唯一解读口径——方案规划（planning）、节简报、
 * 证据评估、质量复核共用，纯函数不碰库。
 */

/** 理解阶段写进 source_units.extra 的单元事实（类型不合的键按缺省处理）。 */
export function unitFactsOf(extra: unknown): { teachingPoints: string[]; chartType: string | null; frameIds: string[] } {
  if (!extra || typeof extra !== 'object') return { teachingPoints: [], chartType: null, frameIds: [] }
  const record = extra as { teachingPoints?: unknown; chartType?: unknown; frameIds?: unknown }
  const raw = record.teachingPoints
  const points = Array.isArray(raw)
    ? raw.filter((point): point is string => typeof point === 'string' && point.trim().length > 0).map((point) => point.trim())
    : []
  return {
    teachingPoints: points,
    chartType: typeof record.chartType === 'string' ? record.chartType : null,
    frameIds: Array.isArray(record.frameIds) ? record.frameIds.filter((id): id is string => typeof id === 'string') : [],
  }
}

/** 教学要点：来自 source_units.extra.teachingPoints（迭代 6 理解阶段）。 */
export function teachingPointsOf(extra: unknown): string[] {
  return unitFactsOf(extra).teachingPoints
}
