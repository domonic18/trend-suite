import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { createModelEntry, updateTaskBinding } from '@/server/models/service'
import { HttpError } from '@/server/lib/http'
import type { SessionUser } from '@trend-suite/contracts'
import { seedProduction } from '../repo'
import { getProductionWorkspaceInternal } from '../service'
import { evaluateSectionQuality, evaluateSectionQualityInternal, loadQualitySnapshot } from './service'

/**
 * 质量复核执行点（教师端需求 T12 / arch/05 §7.1）：快照从库装配（正文、图示、课件、
 * 案例股、绑定素材要点），复核结果落 sections.quality；复核员出错记 error 不抛；
 * 没有通过校验的正文直接 409；写动作权限同其他课程写动作。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'

const SECTION_ID = '1-1'

const GOOD_OUTPUT = JSON.stringify({
  scores: { prose: 2, teaching: 3, figures: 4, interactives: 3, grounding: 4 },
  issues: [{ dimension: 'prose', location: 'L3', problem: '口语碎片', suggestion: '改成完整陈述句' }],
})

const bodyOf = (unitId: string): string => ['# 1. 趋势的定义', '', `趋势是价格运行的方向 [[unit:${unitId}|原片演示]]。`].join('\n')

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

function scriptedFetch(steps: string[]) {
  const fetchImpl = async (_reqUrl: string, _init: RequestInit) => {
    const step = steps.shift()
    if (step === undefined) throw new Error('脚本耗尽：出现未预期的模型调用')
    return jsonResponse({ choices: [{ message: { content: step }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } })
  }
  return { fetchImpl }
}

type Seeded = { teacherId: string; courseId: string; unitId: string }

async function seedCourse(name: string, opts: { body: boolean }): Promise<Seeded> {
  const username = `laoshi-${randomBytes(4).toString('hex')}`
  const account = await createAccount({ username, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(account.id, name)
  await seedProduction(course.id, [{ sectionId: SECTION_ID, title: '1. 趋势的定义', order: 1 }])
  const unitId = `su_${createHash('sha256').update(course.id).digest('hex').slice(0, 16)}`
  const assetId = newId('mediaAsset')
  await query(
    `INSERT INTO media_assets (id, course_id, original_name, source_path, status, duration_s)
     VALUES ($1, $2, 'seed.mp4', 'sources/x/source', 'ready', 120)`,
    [assetId, course.id],
  )
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, visual_desc, extra, chunk_index)
     VALUES ($1, $2, $3, 20000, 50000, $4, '讲师手绘趋势线', $5::jsonb, 0)`,
    [unitId, course.id, assetId, '讲师在周线图上逐笔画出趋势线，讲解高低点抬升的判断依据。', JSON.stringify({ teachingPoints: ['高点低点依次抬升为多头', '先定级别再看方向'] })],
  )
  await query(
    `INSERT INTO figures (id, course_id, section_id, kind, caption, unit_id, sec)
     VALUES ($1, $2, $3, 'keyframe', '高低点依次抬升', $4, 30)`,
    [newId('figure'), course.id, SECTION_ID, unitId],
  )
  await query(
    `INSERT INTO section_case_stocks
       (id, course_id, section_id, code, name, exchange, period, window_start, window_end)
     VALUES ($1, $2, $3, '600036', '招商银行', 'SH', '1w', '2023-01-01', '2023-12-31')`,
    [newId('caseStock'), course.id, SECTION_ID],
  )
  if (opts.body) {
    await query(`UPDATE sections SET body = $3, body_status = 'draft' WHERE course_id = $1 AND section_id = $2`, [
      course.id,
      SECTION_ID,
      bodyOf(unitId),
    ])
  }
  return { teacherId: account.id, courseId: course.id, unitId }
}

async function seedModel(): Promise<void> {
  const entry = await createModelEntry({
    name: '复核员占位模型',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'openai',
    model: 'test-model',
    baseUrl: 'https://section.example.com',
    apiKey: 'sk-test-key',
  })
  await updateTaskBinding({ task: 'content.section_agent', primaryModelId: entry.id, backupModelId: null })
}

async function qualityRow(courseId: string): Promise<{ quality: Record<string, unknown> | null; body_status: string } | null> {
  const rows = await query<{ quality: Record<string, unknown> | null; body_status: string }>(
    `SELECT quality, body_status FROM sections WHERE course_id = $1 AND section_id = $2`,
    [courseId, SECTION_ID],
  )
  return rows[0] ?? null
}

before(async () => {
  if (url) await resetTestDatabase()
  if (url) await seedModel()
})

test('快照：正文锚引用的素材单元带教学要点；图示 / 案例股 / 课件计数同源', { skip }, async () => {
  const seeded = await seedCourse('快照课', { body: true })
  const snapshot = await loadQualitySnapshot(seeded.courseId, SECTION_ID)
  assert.ok(snapshot)
  assert.equal(snapshot.sectionTitle, '1. 趋势的定义')
  assert.equal(snapshot.design, '无')
  assert.deepEqual(snapshot.units.map((u) => u.id), [seeded.unitId])
  assert.deepEqual(snapshot.units[0]?.teachingPoints, ['高点低点依次抬升为多头', '先定级别再看方向'])
  assert.ok(snapshot.units[0]!.excerpt.startsWith('讲师在周线图'))
  assert.equal(snapshot.body, bodyOf(seeded.unitId))
  assert.equal(snapshot.figures.length, 1)
  assert.equal(snapshot.figures[0]?.kind, 'keyframe')
  assert.equal(snapshot.figures[0]?.sec, 30)
  assert.equal(snapshot.widgets.length, 0)
  assert.deepEqual(snapshot.stocks.map((s) => s.code), ['600036'])
})

test('快照：正文 DSL 语法错不炸（单元引用取空，复核员照常判正文）', { skip }, async () => {
  const seeded = await seedCourse('坏正文课', { body: true })
  await query(`UPDATE sections SET body = '# 标题\n:::figure id="未闭合' WHERE course_id = $1`, [seeded.courseId])
  const snapshot = await loadQualitySnapshot(seeded.courseId, SECTION_ID)
  assert.ok(snapshot)
  assert.deepEqual(snapshot.units, [])
})

test('复核：结果落 sections.quality，工作区节行带 quality（右栏同一数据源）', { skip }, async () => {
  const seeded = await seedCourse('复核落库课', { body: true })
  const { fetchImpl } = scriptedFetch([GOOD_OUTPUT])
  const record = await evaluateSectionQualityInternal(seeded.courseId, SECTION_ID, { fetchImpl })

  assert.equal(record.error, null)
  assert.ok(record.result)
  assert.equal(record.result.rubricVersion, 1)
  assert.equal(record.result.passed, false, 'prose 2 分：单维 < 3 不放行')
  assert.equal(record.result.issues[0]?.location, 'L3')

  const row = await qualityRow(seeded.courseId)
  assert.deepEqual(row?.quality, JSON.parse(JSON.stringify(record)))

  const workspace = await getProductionWorkspaceInternal(seeded.courseId)
  const sectionRow = workspace.sections.find((s) => s.sectionId === SECTION_ID)
  assert.equal(sectionRow?.quality?.mean, record.result.mean)
  assert.equal(sectionRow?.quality?.passed, false)
})

test('复核：复评覆盖最新一次', { skip }, async () => {
  const seeded = await seedCourse('复评覆盖课', { body: true })
  const first = await evaluateSectionQualityInternal(seeded.courseId, SECTION_ID, { fetchImpl: scriptedFetch([GOOD_OUTPUT]).fetchImpl })
  assert.equal(first.result?.passed, false)
  const better = JSON.stringify({ scores: { prose: 5, teaching: 5, figures: 5, interactives: 5, grounding: 5 }, issues: [] })
  const second = await evaluateSectionQualityInternal(seeded.courseId, SECTION_ID, { fetchImpl: scriptedFetch([better]).fetchImpl })
  assert.equal(second.result?.passed, true)
  assert.equal(second.result?.reviseRounds, 0, '手动复评不累计返工轮次')
  const row = await qualityRow(seeded.courseId)
  assert.equal((row?.quality as { result: { mean: number } }).result.mean, 5)
})

test('复核员出错：记 error、result 置空，不抛（软门禁不成为节的失败原因）', { skip }, async () => {
  const seeded = await seedCourse('复核员出错课', { body: true })
  const { fetchImpl } = scriptedFetch(['不是 JSON', '{"scores":'])
  const record = await evaluateSectionQualityInternal(seeded.courseId, SECTION_ID, { fetchImpl })
  assert.equal(record.result, null)
  assert.ok(record.error)
  assert.ok(record.error.includes('两次都无法解析'))
  assert.ok(record.error.length <= 300)
  const row = await qualityRow(seeded.courseId)
  assert.equal((row?.quality as { error: string | null }).error, record.error)
})

test('复核：本节还没有通过校验的正文 → 409，不留质量记录', { skip }, async () => {
  const seeded = await seedCourse('无正文课', { body: false })
  await assert.rejects(
    () => evaluateSectionQualityInternal(seeded.courseId, SECTION_ID),
    (err: unknown) => err instanceof HttpError && err.status === 409,
  )
  const row = await qualityRow(seeded.courseId)
  assert.equal(row?.quality, null)
  await assert.rejects(
    () => evaluateSectionQualityInternal(seeded.courseId, '9-9'),
    (err: unknown) => err instanceof HttpError && err.status === 404,
  )
})

test('复核权限：别的 producer 403、operator 403、admin 兼具 producer 权限', { skip }, async () => {
  const seeded = await seedCourse('复核权限课', { body: true })
  const other: SessionUser = { id: 'usr_0000000000000002', username: 'other', role: 'producer', displayName: null }
  await assert.rejects(
    () => evaluateSectionQuality(other, seeded.courseId, SECTION_ID),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  )
  const operator: SessionUser = { id: 'usr_0000000000000003', username: 'op', role: 'operator', displayName: null }
  await assert.rejects(
    () => evaluateSectionQuality(operator, seeded.courseId, SECTION_ID),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  )
  const admin: SessionUser = { id: 'usr_0000000000000004', username: 'admin', role: 'admin', displayName: null }
  const record = await evaluateSectionQuality(admin, seeded.courseId, SECTION_ID, {
    fetchImpl: scriptedFetch([GOOD_OUTPUT]).fetchImpl,
  })
  assert.ok(record.result)
})
