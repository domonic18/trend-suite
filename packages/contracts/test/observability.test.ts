import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  usageCallRowView,
  usageQueryParams,
  usageReportResponse,
  usageSummaryView,
} from '../src/index'

test('usageQueryParams 默认近页码与页大小，拒绝越界分页与非法来源', () => {
  const parsed = usageQueryParams.parse({})
  assert.equal(parsed.page, 1)
  assert.equal(parsed.pageSize, 25)

  assert.throws(() => usageQueryParams.parse({ pageSize: 101 }))
  assert.throws(() => usageQueryParams.parse({ source: 'unknown' }))
  assert.throws(() => usageQueryParams.parse({ from: '2026/12/01' }))
})

test('usageSummaryView 允许未配置日预算（null）与无延迟样本（null 分位）', () => {
  const summary = usageSummaryView.parse({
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
  })
  assert.equal(summary.dailyBudgetTokens, null)
})

test('usageCallRowView 接受运行中（token 未落账）的行', () => {
  const row = usageCallRowView.parse({
    id: 'air_1',
    createdAt: '2026-12-13T00:00:00.000Z',
    source: 'producer',
    taskKey: 'production.section',
    refType: 'production_section',
    refId: 'sec_1',
    courseId: null,
    courseTitle: null,
    actorName: null,
    model: 'glm-4.6',
    provider: 'zhipu',
    status: 'running',
    tokensIn: null,
    tokensOut: null,
    tokensCached: null,
    tokensReasoning: null,
    latencyMs: null,
  })
  assert.equal(row.status, 'running')
})

test('usageReportResponse 校验拆解行与区间回显', () => {
  const report = usageReportResponse.parse({
    from: '2026-11-14',
    to: '2026-12-13',
    summary: {
      totalCalls: 2,
      succeededCalls: 1,
      failedCalls: 1,
      tokensIn: 100,
      tokensOut: 50,
      tokensCached: 20,
      tokensReasoning: 10,
      totalTokens: 150,
      imageCount: 0,
      asrCalls: 0,
      p50LatencyMs: 1200,
      p95LatencyMs: 2400,
      dailyBudgetTokens: 5000000,
      todayUsedTokens: 150,
    },
    daily: [
      {
        date: '2026-12-13',
        calls: 2,
        failedCalls: 1,
        tokensIn: 100,
        tokensOut: 50,
        tokensCached: 20,
        tokensReasoning: 10,
      },
    ],
    byModel: [
      {
        key: 'glm-4.6',
        label: 'glm-4.6',
        calls: 2,
        failedCalls: 1,
        tokensIn: 100,
        tokensOut: 50,
        tokensCached: 20,
        tokensReasoning: 10,
        totalTokens: 150,
        avgLatencyMs: 1500,
      },
    ],
    byTask: [],
    bySource: [],
    byCourse: [
      {
        courseId: 'crs_1',
        courseTitle: '演示课',
        calls: 2,
        totalTokens: 150,
        tokensIn: 100,
        tokensOut: 50,
        failedCalls: 1,
      },
    ],
    filters: { courses: [], models: ['glm-4.6'], taskKeys: ['production.section'] },
    items: [],
    page: 1,
    pageSize: 25,
    total: 2,
  })
  assert.equal(report.from, '2026-11-14')
  assert.equal(report.byModel[0]?.key, 'glm-4.6')
})
