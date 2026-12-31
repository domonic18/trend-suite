import { shanghaiToday, shiftDay, type UsageBreakdownRowView, type UsageSummaryView } from '@trend-suite/contracts'
import type { UsageQuery } from '../../api'

/**
 * 运行统计的纯逻辑（区间 / 快捷档 / 筛选判定 / 预算语义 / 分页）：
 * 组件只负责渲染；「今天」可注入，测试不依赖真实时钟。
 */

export const USAGE_PAGE_SIZE = 25

export const QUICK_RANGES: readonly { days: number; label: string }[] = [
  { days: 7, label: '近 7 天' },
  { days: 30, label: '近 30 天' },
  { days: 90, label: '近 90 天' },
]

/** 任务阶段兜底文案（服务端未给 label 的历史 taskKey）。 */
export const TASK_FALLBACK_LABELS: Record<string, string> = {
  'content.curriculum': '课程方案起草',
  'content.case_stocks': '案例股清单',
  'content.figure_spec': '图示规格',
  'content.widget_spec': '课件规格',
  'content.section_draft': '节教材起草',
  rubric_review: '节评审',
  'content.section_agent': '节制作 Agent',
  'vision.describe': '素材理解',
  'content.figure_generated': '装饰图生成',
  'student.qa': '学员问答',
}

/** 近 N 天（自然日，含今天）的起止日期。 */
export function defaultRange(days = 30, today: string = shanghaiToday()): { from: string; to: string } {
  return { from: shiftDay(today, -(days - 1)), to: today }
}

/** 当前区间命中哪个快捷档（结束日不是今天则不算）；未命中给 null。 */
export function activeQuickDays(
  query: { from?: string | undefined; to?: string | undefined },
  today: string = shanghaiToday(),
): number | null {
  if (query.to !== today) return null
  for (const item of QUICK_RANGES) {
    if (query.from === shiftDay(today, -(item.days - 1))) return item.days
  }
  return null
}

/** 除默认区间外是否还有筛选（决定是否显示「重置筛选」）。 */
export function hasExtraFilter(query: UsageQuery, initial: { from: string; to: string }): boolean {
  return Boolean(
    query.courseId ||
      query.taskKey ||
      query.model ||
      query.source ||
      query.status ||
      query.from !== initial.from ||
      query.to !== initial.to,
  )
}

export type BudgetTone = 'ok' | 'warn' | 'err' | null

/** 预算语义：未设上限 null；≥100% 超限；≥80% 接近；否则正常。 */
export function budgetTone(summary: UsageSummaryView): BudgetTone {
  if (!summary.dailyBudgetTokens) return null
  if (summary.todayUsedTokens >= summary.dailyBudgetTokens) return 'err'
  if (summary.todayUsedTokens >= summary.dailyBudgetTokens * 0.8) return 'warn'
  return 'ok'
}

/** 预算使用率（0–100 的整数，夹取上限）；未设上限给 null。 */
export function budgetPercent(summary: UsageSummaryView): number | null {
  if (!summary.dailyBudgetTokens) return null
  return Math.min(100, Math.round((summary.todayUsedTokens / summary.dailyBudgetTokens) * 100))
}

export function pageCountOf(report: { total: number; pageSize: number } | null): number {
  return report ? Math.max(1, Math.ceil(report.total / report.pageSize)) : 1
}

/** taskKey → 中文标签：服务端给的优先，兜底表其次，都没有就用键本身。 */
export function taskLabelMap(byTask: readonly UsageBreakdownRowView[]): Map<string, string> {
  const map = new Map<string, string>(Object.entries(TASK_FALLBACK_LABELS))
  for (const row of byTask) map.set(row.key, row.label)
  return map
}
