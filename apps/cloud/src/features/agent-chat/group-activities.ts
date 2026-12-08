import { formatDuration, type ActivityRow } from './fold-events'

/**
 * 活动行聚合（渲染层纯函数，arch/08 §6）：思考一行一族；工具行按人话标签
 * 归族——唯独 op==='read' 的读取类工具跨标签互聚为一族「查阅课程资料」
 * （读哪些资料对教师是过程细节，合并后更安静）；在途行独占一族、收口后再
 * 并进聚合。多条族显示「已… N 次」+ 合计耗时 + 失败计数；单条仍用自身
 * 标签。原始 JSON 与内部工具名不出现：label / argsSummary / resultSummary
 * 都是服务端算好的教师口径。
 */

/** read 族显示名（单条读取行仍用自身标签，此名只出现在多条聚合）。 */
export const READ_FAMILY_LABEL = '查阅课程资料'

/** 行的展开内容：思考文本 / 工具参数与结果 / 逐条活动行。 */
export type RowDetail =
  | { kind: 'markdown'; text: string }
  | { kind: 'args'; args: string | null; result: string | null }
  | { kind: 'rows'; rows: ActivityRow[] }

export type RowModel = {
  key: string
  /** 图标按行类型选（thinking=Brain；tool 按 op），状态走图标态而非方框。 */
  kind: ActivityRow['kind']
  op: ActivityRow['op']
  label: string
  /** 行内摘要（工具参数，如「· 3 个文件」）。 */
  argsSummary: string | null
  /** 失败说明：单条失败带原因，聚合带「k 次失败」。 */
  errText: string | null
  status: ActivityRow['status']
  /** 聚合行的合计耗时（单条不显示——参考形态的行尾不带时间）。 */
  durationMs: number | null
  detail: RowDetail | null
}

/** 聚合键：在途行独占；思考一族；读取类跨标签互聚；其余工具按标签归族。 */
export function groupKey(row: ActivityRow): string {
  if (row.status === 'running') return `live:${row.key}`
  if (row.kind === 'thinking') return 'thinking'
  if (row.op === 'read') return 'read'
  return `tool:${row.label}`
}

export function modelOfGroup(rows: ActivityRow[]): RowModel {
  const first = rows[0]!
  if (first.status === 'running') {
    return {
      key: first.key,
      kind: first.kind,
      op: first.op,
      label: first.label,
      argsSummary: first.argsSummary,
      errText: null,
      status: 'running',
      durationMs: null,
      detail:
        first.kind === 'thinking'
          ? { kind: 'markdown', text: first.detail ?? '' }
          : { kind: 'args', args: first.argsSummary, result: first.resultSummary },
    }
  }
  const fails = rows.filter((row) => row.status === 'err')
  const durationMs = rows.reduce((sum, row) => sum + (row.durationMs ?? 0), 0)
  if (rows.length === 1) {
    const expandable =
      first.kind === 'thinking'
        ? (first.detail ?? '').length > 0
        : (first.argsSummary ?? first.resultSummary) != null
    return {
      key: first.key,
      kind: first.kind,
      op: first.op,
      label: `已${first.label}`,
      argsSummary: first.kind === 'tool' ? first.argsSummary : null,
      errText: first.status === 'err' ? first.resultSummary ?? null : null,
      status: first.status,
      durationMs: null,
      detail: expandable
        ? first.kind === 'thinking'
          ? { kind: 'markdown', text: first.detail ?? '' }
          : { kind: 'args', args: first.argsSummary, result: first.resultSummary }
        : null,
    }
  }
  // 思考行各带秒数（思考 3 秒 / 思考 5 秒）聚合成「已思考 N 次」；读取类
  // 跨标签聚合成「已查阅课程资料 N 次」；其余按标签「已… N 次」+ 合计耗时。
  const base =
    first.kind === 'thinking'
      ? '已思考'
      : first.op === 'read'
        ? `已${READ_FAMILY_LABEL}`
        : `已${first.label}`
  return {
    key: `group:${first.key}`,
    kind: first.kind,
    op: first.op,
    label: `${base} ${rows.length} 次`,
    argsSummary: null,
    errText: fails.length > 0 ? `${fails.length} 次失败` : null,
    status: fails.length > 0 ? 'err' : 'ok',
    durationMs,
    detail: { kind: 'rows', rows },
  }
}

/** 相邻同键聚合成组（在途行天然独占）。 */
export function groupActivities(rows: ActivityRow[]): ActivityRow[][] {
  const groups: ActivityRow[][] = []
  for (const row of rows) {
    const last = groups[groups.length - 1]
    if (last && groupKey(last[0]!) === groupKey(row)) last.push(row)
    else groups.push([row])
  }
  return groups
}

/** React key：单条用自身 key，聚合用族首 key 前缀。 */
export function groupReactKey(group: ActivityRow[]): string {
  return group.length === 1 ? group[0]!.key : `group:${group[0]!.key}`
}

/** 聚合行尾的合计耗时人话（单条为 null 不显示）。 */
export function groupDurationText(model: RowModel): string | null {
  return model.durationMs ? formatDuration(model.durationMs) : null
}
