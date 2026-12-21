import 'server-only'
import {
  USAGE_SOURCE_LABELS,
  shanghaiToday,
  shiftDay,
  type SessionUser,
  type UsageQueryParams,
  type UsageReportResponse,
} from '@trend-suite/contracts'
import { getEnv } from '@/env'
import { withTransaction } from '@/server/lib/db'
import { TASK_SLOTS } from '@/server/models/service'
import {
  breakdownOf,
  breakdownBy,
  buildScope,
  byCourseOf,
  dailyRowsOf,
  filtersOf,
  itemOf,
  itemsAllOf,
  itemsOf,
  summaryOf,
  todayUsageOf,
} from './usage-repo'

/**
 * 运行统计（运营台需求 §6）：`ai_runs` / `ai_usage_events` 账本的只读聚合编排。
 * 口径钉死三条——
 *   1. 自然日一律 Asia/Shanghai 切分（空日补零）；「当日预算消耗」例外，
 *      与预算硬停（llm/ledger.ts assertProducerBudget 的 date_trunc）同一口径，
 *      否则进度条与真实拦截点对不上。
 *   2. tokens_cached / tokens_reasoning 是 tokens_in / tokens_out 的细分，
 *      只做拆解展示，totalTokens 不重复计入。
 *   3. producer 强制只看本人课程的调用（fail-closed：无课程归属的行也不给看）。
 * SQL 与行→视图映射在 usage-repo.ts。
 */

export { shanghaiToday }

export function resolveRange(params: UsageQueryParams): { from: string; to: string } {
  const to = params.to ?? shanghaiToday()
  const from = params.from ?? shiftDay(to, -29)
  return { from, to }
}

function taskLabel(taskKey: string): string {
  return TASK_SLOTS.find((slot) => slot.task === taskKey)?.label ?? taskKey
}

export async function getUsageReport(
  actor: SessionUser,
  params: UsageQueryParams,
): Promise<UsageReportResponse> {
  const range = resolveRange(params)
  const pageNum = params.page ?? 1
  const pageSize = params.pageSize ?? 25
  return withTransaction(async (client) => {
    const scope = buildScope(actor, params, range)
    // 筛选下拉候选只受时间区间与角色约束，选中单个课程/模型后仍可直接切到其他项。
    const filterScope = buildScope(actor, { page: 1, pageSize: 25 }, range)
    const [summary, dailyRows, byModel, byTask, bySource, byCourse, filters, page] = await Promise.all([
      summaryOf(client, scope),
      dailyRowsOf(client, scope),
      breakdownBy(client, scope, `COALESCE(r.model, '—')`),
      breakdownBy(client, scope, 'r.task_key'),
      breakdownBy(client, scope, 'r.source'),
      byCourseOf(client, scope),
      filtersOf(client, filterScope),
      itemsOf(client, scope, pageNum, pageSize),
    ])
    const budget = getEnv().AI_TOKEN_BUDGET_DAILY
    summary.dailyBudgetTokens = budget > 0 ? budget : null
    summary.todayUsedTokens = await todayUsageOf(client)

    const byDay = new Map(dailyRows.map((row) => [row.day, row]))
    const daily: UsageReportResponse['daily'] = []
    let cursor = range.from
    while (cursor <= range.to) {
      const row = byDay.get(cursor)
      daily.push({
        date: cursor,
        calls: row?.calls ?? 0,
        failedCalls: row?.failed_calls ?? 0,
        tokensIn: Number(row?.tokens_in ?? 0),
        tokensOut: Number(row?.tokens_out ?? 0),
        tokensCached: Number(row?.tokens_cached ?? 0),
        tokensReasoning: Number(row?.tokens_reasoning ?? 0),
      })
      cursor = shiftDay(cursor, 1)
    }

    return {
      from: range.from,
      to: range.to,
      summary,
      daily,
      byModel: byModel.map((row) => breakdownOf(row, row.key)),
      byTask: byTask.map((row) => breakdownOf(row, taskLabel(row.key))),
      bySource: bySource.map((row) => breakdownOf(row, USAGE_SOURCE_LABELS[row.key as keyof typeof USAGE_SOURCE_LABELS] ?? row.key)),
      byCourse,
      filters,
      items: page.items,
      page: pageNum,
      pageSize,
      total: page.total,
    }
  })
}

/** CSV 导出：当前筛选条件的全集明细（不分页），UTF-8 BOM 头保证 Excel 直接可读。 */
export async function getUsageCsv(actor: SessionUser, params: UsageQueryParams): Promise<string> {
  const range = resolveRange(params)
  const scope = buildScope(actor, params, range)
  return withTransaction(async (client) => {
    const rows = await itemsAllOf(client, scope)
    const header = '时间,来源,任务阶段,课程,操作者,模型,厂商,状态,输入Token,输出Token,缓存命中,思考,耗时ms'
    const esc = (value: string): string => {
      const s = value.replace(/"/g, '""')
      return /[",\n]/.test(s) ? `"${s}"` : s
    }
    const lines = rows.map((raw) => {
      const row = itemOf(raw)
      return [
        row.createdAt,
        USAGE_SOURCE_LABELS[row.source] ?? row.source,
        taskLabel(row.taskKey),
        row.courseTitle ?? '',
        row.actorName ?? '',
        row.model,
        row.provider,
        row.status,
        row.tokensIn ?? '',
        row.tokensOut ?? '',
        row.tokensCached ?? '',
        row.tokensReasoning ?? '',
        row.latencyMs ?? '',
      ]
        .map((cell) => esc(String(cell)))
        .join(',')
    })
    return `﻿${[header, ...lines].join('\r\n')}`
  })
}
