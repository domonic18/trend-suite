import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { UsageSummaryView } from '@trend-suite/contracts'
import {
  activeQuickDays,
  budgetPercent,
  budgetTone,
  defaultRange,
  hasExtraFilter,
  pageCountOf,
  taskLabelMap,
} from './usage-query'

const TODAY = '2026-01-31'

const summary = (over: Partial<UsageSummaryView> = {}): UsageSummaryView => ({
  totalCalls: 0,
  succeededCalls: 0,
  failedCalls: 0,
  tokensIn: 0,
  tokensOut: 0,
  tokensCached: 0,
  tokensReasoning: 0,
  totalTokens: 0,
  imageCount: 0,
  asrCalls: 0,
  p50LatencyMs: null,
  p95LatencyMs: null,
  dailyBudgetTokens: null,
  todayUsedTokens: 0,
  ...over,
})

test('默认区间：含今天，跨月正确', () => {
  assert.deepEqual(defaultRange(30, TODAY), { from: '2026-01-02', to: '2026-01-31' })
  assert.deepEqual(defaultRange(7, TODAY), { from: '2026-01-25', to: '2026-01-31' })
  assert.deepEqual(defaultRange(1, TODAY), { from: '2026-01-31', to: '2026-01-31' })
  assert.deepEqual(defaultRange(30, '2026-03-02'), { from: '2026-02-01', to: '2026-03-02' })
})

test('快捷档命中：结束日必须是今天，区间精确匹配', () => {
  assert.equal(activeQuickDays({ from: '2026-01-25', to: TODAY }, TODAY), 7)
  assert.equal(activeQuickDays({ from: '2026-01-02', to: TODAY }, TODAY), 30)
  assert.equal(activeQuickDays({ from: '2026-01-01', to: TODAY }, TODAY), null)
  assert.equal(activeQuickDays({ from: '2026-01-25', to: '2026-01-30' }, TODAY), null)
  assert.equal(activeQuickDays({}, TODAY), null)
})

test('额外筛选判定：默认区间不算，换区间或加维度算', () => {
  const initial = defaultRange(30, TODAY)
  assert.equal(hasExtraFilter({ from: initial.from, to: initial.to }, initial), false)
  assert.equal(hasExtraFilter({ from: '2026-01-01', to: initial.to }, initial), true)
  assert.equal(hasExtraFilter({ from: initial.from, to: initial.to, model: 'gpt' }, initial), true)
  assert.equal(hasExtraFilter({ from: initial.from, to: initial.to, status: 'failed' }, initial), true)
  assert.equal(hasExtraFilter({ from: initial.from, to: initial.to, source: 'cloud' }, initial), true)
})

test('预算语义：未设上限 / 正常 / 接近 / 超限', () => {
  assert.equal(budgetTone(summary()), null)
  assert.equal(budgetPercent(summary()), null)
  assert.equal(budgetTone(summary({ dailyBudgetTokens: 100, todayUsedTokens: 79 })), 'ok')
  assert.equal(budgetTone(summary({ dailyBudgetTokens: 100, todayUsedTokens: 80 })), 'warn')
  assert.equal(budgetTone(summary({ dailyBudgetTokens: 100, todayUsedTokens: 100 })), 'err')
  assert.equal(budgetTone(summary({ dailyBudgetTokens: 100, todayUsedTokens: 150 })), 'err')
  assert.equal(budgetPercent(summary({ dailyBudgetTokens: 100, todayUsedTokens: 150 })), 100)
  assert.equal(budgetPercent(summary({ dailyBudgetTokens: 100, todayUsedTokens: 33 })), 33)
})

test('分页：空报告 1 页；非整除向上取整', () => {
  assert.equal(pageCountOf(null), 1)
  assert.equal(pageCountOf({ total: 0, pageSize: 25 }), 1)
  assert.equal(pageCountOf({ total: 25, pageSize: 25 }), 1)
  assert.equal(pageCountOf({ total: 26, pageSize: 25 }), 2)
})

test('任务阶段标签：服务端优先，兜底表其次，未知用键本身', () => {
  const map = taskLabelMap([
    { key: 'rubric_review', label: '服务端口径', calls: 1, failedCalls: 0, tokensIn: 0, tokensOut: 0, tokensCached: 0, tokensReasoning: 0, totalTokens: 0, avgLatencyMs: null },
    { key: 'custom.task', label: '自定义任务', calls: 1, failedCalls: 0, tokensIn: 0, tokensOut: 0, tokensCached: 0, tokensReasoning: 0, totalTokens: 0, avgLatencyMs: null },
  ])
  assert.equal(map.get('rubric_review'), '服务端口径')
  assert.equal(map.get('content.section_draft'), '节教材起草')
  assert.equal(map.get('custom.task'), '自定义任务')
  assert.equal(map.get('unknown.key'), undefined)
})
