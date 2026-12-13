import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import type { SessionUser } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { getUsageCsv, getUsageReport, shanghaiToday } from './usage'

/**
 * 运行统计聚合用例：多维拆解、空日补零、分页、CSV 与 producer 隔离。
 * ai_runs 直接插行（账本形状即输入），采集端到端另有 llm/channel 测试覆盖。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')

function actorOf(id: string, role: SessionUser['role']): SessionUser {
  return { id, role, username: `u_${id.slice(0, 6)}`, displayName: null } as SessionUser
}

let producerA: SessionUser
let admin: SessionUser
let courseA: string
let courseB: string

async function insertRun(input: {
  source?: string
  taskKey?: string
  model?: string
  status?: string
  tokensIn?: number | null
  tokensOut?: number | null
  tokensCached?: number | null
  tokensReasoning?: number | null
  latencyMs?: number | null
  courseId?: string | null
  createdAt: Date
}): Promise<string> {
  const id = `air_${Math.random().toString(36).slice(2)}`
  await query(
    `INSERT INTO ai_runs (id, source, task_key, ref_type, ref_id, model, provider, status,
       tokens_in, tokens_out, tokens_cached, tokens_reasoning, latency_ms, course_id, created_at, finished_at)
     VALUES ($1, $2, $3, 'course', 'x', $4, 'test', $5, $6, $7, $8, $9, $10, $11, $12, now())`,
    [
      id,
      input.source ?? 'producer',
      input.taskKey ?? 'content.section_agent',
      input.model ?? 'model-x',
      input.status ?? 'succeeded',
      input.tokensIn ?? null,
      input.tokensOut ?? null,
      input.tokensCached ?? null,
      input.tokensReasoning ?? null,
      input.latencyMs ?? null,
      input.courseId ?? null,
      input.createdAt,
    ],
  )
  if (input.tokensIn != null || input.tokensOut != null) {
    await query(
      `INSERT INTO ai_usage_events (id, run_id, kind, tokens_in, tokens_out) VALUES ($1, $2, 'tokens', $3, $4)`,
      [`aiu_${id}`, id, input.tokensIn ?? null, input.tokensOut ?? null],
    )
  }
  return id
}

const at = (dayOffset: number, hour = 10): Date => {
  // Asia/Shanghai 的 dayOffset 天前 hour 点（UTC+8 固定偏移）
  const now = new Date()
  const d = new Date(now.getTime() + 8 * 3600_000)
  d.setUTCHours(hour, 0, 0, 0)
  return new Date(d.getTime() - dayOffset * 24 * 3600_000 - 8 * 3600_000)
}

before(async () => {
  if (!url) return
  await resetTestDatabase()
  const a = await createAccount({ username: 'usage_a', password: 'Passw0rd!x', role: 'producer' })
  const b = await createAccount({ username: 'usage_b', password: 'Passw0rd!x', role: 'producer' })
  const ad = await createAccount({ username: 'usage_adm', password: 'Passw0rd!x', role: 'admin' })
  producerA = actorOf(a.id, 'producer')
  admin = actorOf(ad.id, 'admin')
  courseA = (await createCourse(a.id, 'A 的课')).id
  courseB = (await createCourse(b.id, 'B 的课')).id

  // 今天：A 课两条（一条失败）+ B 课一条 + 无课程归属一条（cloud 来源）
  await insertRun({
    tokensIn: 100, tokensOut: 50, tokensCached: 20, tokensReasoning: 10,
    latencyMs: 1000, courseId: courseA, createdAt: at(0, 9),
  })
  await insertRun({
    status: 'failed', tokensIn: 30, tokensOut: null, latencyMs: 3000,
    courseId: courseA, createdAt: at(0, 11), taskKey: 'content.curriculum',
  })
  await insertRun({
    tokensIn: 200, tokensOut: 80, latencyMs: 2000, courseId: courseB,
    createdAt: at(0, 12), model: 'model-y',
  })
  await insertRun({
    source: 'cloud', tokensIn: 1000, tokensOut: 500, courseId: null,
    createdAt: at(0, 13), model: 'model-x',
  })
  // 3 天前：A 课一条（留出中间空日验证补零）
  await insertRun({
    tokensIn: 10, tokensOut: 5, latencyMs: 500, courseId: courseA, createdAt: at(3, 9),
  })
  // 图片计量事件：挂一条图片 run
  const imageRun = await insertRun({
    tokensIn: null, tokensOut: null, courseId: courseA, createdAt: at(0, 14),
  })
  await query(
    `INSERT INTO ai_usage_events (id, run_id, kind, tokens_out) VALUES ($1, $2, 'images', 1)`,
    [`aiu_img_${imageRun}`, imageRun],
  )
})

test('admin 全局：summary 汇总、细分不重复计入总量、延迟分位', { skip }, async () => {
  const report = await getUsageReport(admin, { page: 1, pageSize: 25 })
  assert.equal(report.from < report.to, true)
  assert.equal(report.summary.totalCalls, 6)
  assert.equal(report.summary.succeededCalls, 5)
  assert.equal(report.summary.failedCalls, 1)
  assert.equal(report.summary.tokensIn, 100 + 30 + 200 + 1000 + 10)
  assert.equal(report.summary.tokensOut, 50 + 80 + 500 + 5)
  assert.equal(report.summary.tokensCached, 20)
  assert.equal(report.summary.tokensReasoning, 10)
  assert.equal(report.summary.totalTokens, report.summary.tokensIn + report.summary.tokensOut)
  assert.equal(report.summary.imageCount, 1)
  assert.equal(report.summary.p50LatencyMs !== null, true)
  assert.equal(report.summary.p95LatencyMs !== null && report.summary.p95LatencyMs >= (report.summary.p50LatencyMs ?? 0), true)
  assert.equal(report.summary.dailyBudgetTokens, null)
  // 与预算硬停同口径：source='producer' 的**全部**计量事件（含 images 的 1），
  // 三天前的行不在「当日」内。
  assert.equal(report.summary.todayUsedTokens, 100 + 50 + 30 + 200 + 80 + 1)
})

test('每日序列按 Asia/Shanghai 自然日补零（近 30 天连续）', { skip }, async () => {
  const report = await getUsageReport(admin, { page: 1, pageSize: 25 })
  assert.equal(report.daily.length, 30)
  assert.equal(report.daily[0]?.date, report.from)
  assert.equal(report.daily[29]?.date, report.to)
  assert.equal(report.daily[29]?.date, shanghaiToday())
  const today = report.daily[29]
  assert.equal(today?.calls, 5)
  assert.equal(today?.failedCalls, 1)
  // 昨天（offset 1）没有任何调用 → 补零行
  assert.deepEqual(report.daily[28], {
    date: report.daily[28]?.date,
    calls: 0, failedCalls: 0, tokensIn: 0, tokensOut: 0, tokensCached: 0, tokensReasoning: 0,
  })
  // 3 天前有一条
  assert.equal(report.daily[26]?.calls, 1)
})

test('拆解行：按模型/任务阶段（中文名）/来源，按课程排行', { skip }, async () => {
  const report = await getUsageReport(admin, { page: 1, pageSize: 25 })
  const modelX = report.byModel.find((row) => row.key === 'model-x')
  assert.equal(modelX?.calls, 5)
  assert.equal(modelX?.totalTokens, 100 + 50 + 30 + 1000 + 500 + 10 + 5)
  const curriculum = report.byTask.find((row) => row.key === 'content.curriculum')
  assert.equal(curriculum?.label, '课程方案起草')
  const section = report.byTask.find((row) => row.key === 'content.section_agent')
  assert.equal(section?.label, '节制作 Agent')
  const bySource = report.bySource.find((row) => row.key === 'cloud')
  assert.equal(bySource?.label, '云端任务')
  assert.equal(bySource?.totalTokens, 1500)
  // 排行按总 token 降序：B 课 280 > A 课 195
  assert.equal(report.byCourse[0]?.courseId, courseB)
  assert.equal(report.byCourse[0]?.courseTitle, 'B 的课')
  assert.equal(report.byCourse[1]?.courseId, courseA)
  assert.equal(report.byCourse[1]?.failedCalls, 1)
})

test('筛选：课程/模型/状态过滤 + 筛选候选与分页', { skip }, async () => {
  const filtered = await getUsageReport(admin, { courseId: courseB, page: 1, pageSize: 25 })
  assert.equal(filtered.summary.totalCalls, 1)
  assert.equal(filtered.byCourse.length, 1)
  assert.equal(filtered.byCourse[0]?.courseId, courseB)
  // 筛选单个课程后，下拉候选仍保留区间内其他可选课程，方便直接切换
  assert.deepEqual(
    filtered.filters.courses.map((c) => c.courseId).sort(),
    [courseA, courseB].sort(),
  )

  const failedOnly = await getUsageReport(admin, { status: 'failed', page: 1, pageSize: 25 })
  assert.equal(failedOnly.summary.totalCalls, 1)
  assert.equal(failedOnly.summary.succeededCalls, 0)

  const courses = await getUsageReport(admin, { page: 1, pageSize: 25 })
  assert.deepEqual(
    courses.filters.courses.map((c) => c.courseId).sort(),
    [courseA, courseB].sort(),
  )
  assert.ok(courses.filters.models.includes('model-x'))
  assert.ok(courses.filters.taskKeys.includes('content.curriculum'))

  const paged = await getUsageReport(admin, { page: 1, pageSize: 2 })
  assert.equal(paged.items.length, 2)
  assert.equal(paged.total, 6)
  const paged2 = await getUsageReport(admin, { page: 3, pageSize: 2 })
  assert.equal(paged2.items.length, 2)
  const paged4 = await getUsageReport(admin, { page: 4, pageSize: 2 })
  assert.equal(paged4.items.length, 0)
  // 明细行形状：时间倒序 + 状态枚举
  assert.equal(paged.items[0]?.status, 'succeeded')
})

test('producer 隔离：只见本人课程，无课程归属的行不暴露（fail-closed）', { skip }, async () => {
  const mine = await getUsageReport(producerA, { page: 1, pageSize: 25 })
  // A 课：今天 2 条 + 图片 run 1 条 + 3 天前 1 条 = 4；B 课与 cloud 行不可见
  assert.equal(mine.summary.totalCalls, 4)
  assert.equal(mine.summary.tokensIn, 100 + 30 + 10)
  assert.equal(mine.byCourse.length, 1)
  assert.equal(mine.byCourse[0]?.courseId, courseA)
  assert.deepEqual(
    mine.items.every((item) => item.courseId === courseA),
    true,
  )
  // 筛选候选也只有本人的课
  assert.deepEqual(mine.filters.courses.map((c) => c.courseId), [courseA])
  // 显式筛选别人的课 → 空结果而非越权数据
  const cross = await getUsageReport(producerA, { courseId: courseB, page: 1, pageSize: 25 })
  assert.equal(cross.summary.totalCalls, 0)
  assert.equal(cross.items.length, 0)
})

test('CSV 导出：UTF-8 BOM + 表头 + producer 过滤生效', { skip }, async () => {
  const csvAdmin = await getUsageCsv(admin, { page: 1, pageSize: 25 })
  assert.ok(csvAdmin.startsWith('﻿时间,来源,任务阶段,课程,操作者,模型,厂商,状态,输入Token,输出Token,缓存命中,思考,耗时ms'))
  assert.equal(csvAdmin.split('\r\n').length, 7)
  assert.ok(csvAdmin.includes('云端任务'))
  assert.ok(csvAdmin.includes('课程方案起草'))

  const csvA = await getUsageCsv(producerA, { page: 1, pageSize: 25 })
  assert.equal(csvA.split('\r\n').length, 5)
  assert.ok(!csvA.includes('B 的课'))
  assert.ok(!csvA.includes('云端任务'))
})
