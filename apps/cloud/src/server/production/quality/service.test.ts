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
import type { SectionQuality, SessionUser } from '@trend-suite/contracts'
import { seedProduction } from '../repo'
import { getProductionWorkspaceInternal } from '../service'
import { renderGateIssues, reviseRoundOf, runQualityGate } from './gate'
import { RUBRIC_VERSION } from './rubric'
import { evaluateSectionQuality, evaluateSectionQualityInternal, loadQualitySnapshot } from './service'

/**
 * 质量复核执行点与门禁（教师端需求 T12 / arch/05 §7.1）：快照从库装配（正文、图示、课件、
 * 案例股、绑定素材要点），复核结果落 sections.quality；复核员出错记 error 不抛；
 * 没有通过校验的正文直接 409；写动作权限同其他课程写动作。
 * 门禁四条路：首评达标放行 / 首评不达标返工一轮（REVIEW 软评审）/ 返工后仍不达标放行标记 /
 * 复核员出错跳过——任何一条路都不抛、不挂节。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'

const SECTION_ID = '1-1'

const GOOD_OUTPUT = JSON.stringify({
  scores: { prose: 2, teaching: 3, figures: 4, interactives: 3, grounding: 4, presentation: 3 },
  issues: [{ dimension: 'prose', location: 'L3', problem: '口语碎片', suggestion: '改成完整陈述句' }],
})
/** 达标输出：六维全 5 分（首评即放行 / 返工后放行）。 */
const PASS_OUTPUT = JSON.stringify({ scores: { prose: 5, teaching: 5, figures: 5, interactives: 5, grounding: 5, presentation: 5 }, issues: [] })

const bodyOf = (unitId: string): string => ['# 1. 趋势的定义', '', `趋势是价格运行的方向 [[unit:${unitId}|原片演示]]。`].join('\n')

/** 复核员走流式（runLlmTextStream）：脚本步进回 SSE 帧（正文拆两片喂解析器）。 */
function scriptedFetch(steps: string[]) {
  const fetchImpl = async (_reqUrl: string, _init: RequestInit) => {
    const step = steps.shift()
    if (step === undefined) throw new Error('脚本耗尽：出现未预期的模型调用')
    const mid = Math.ceil(step.length / 2)
    const frames = [
      { choices: [{ delta: { content: step.slice(0, mid) } }] },
      { choices: [{ delta: { content: step.slice(mid) } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } },
    ]
    const body = frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n'
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  return { fetchImpl }
}

type Seeded = { teacherId: string; courseId: string; assetId: string; unitId: string }

let unitSeq = 0
/** 再种一个证据单元（同课同素材），返回 id；正文 / 图 / 课件从不同路径引用它。起始毫秒递增——(asset_id, start_ms) 唯一。 */
async function seedUnit(courseId: string, assetId: string, text: string, tag: string): Promise<string> {
  unitSeq += 1
  const unitId = `su_${createHash('sha256').update(`${courseId}:${tag}`).digest('hex').slice(0, 16)}`
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, visual_desc, extra, chunk_index)
     VALUES ($1, $2, $3, $4, $5, $6, '', '{}'::jsonb, 1)`,
    [unitId, courseId, assetId, 100_000 + unitSeq * 30_000, 100_000 + unitSeq * 30_000 + 25_000, text],
  )
  return unitId
}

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
  return { teacherId: account.id, courseId: course.id, assetId, unitId }
}

/** 种一个声明式课件（mcq-quiz 的 code 必须为 NULL——表级 CHECK）。 */
async function seedWidget(courseId: string, spec: Record<string, unknown>): Promise<void> {
  await query(
    `INSERT INTO widget_specs (id, course_id, section_id, type, code, spec_version, spec)
     VALUES ($1, $2, $3, 'mcq-quiz', NULL, 1, $4::jsonb)`,
    [newId('widget'), courseId, SECTION_ID, JSON.stringify(spec)],
  )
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
  assert.equal(snapshot.figures[0]?.referenced, false, '正文没有 :::figure 引用该图 → 按凑数图标记')
  assert.equal(snapshot.widgets.length, 0)
  assert.deepEqual(snapshot.stocks.map((s) => s.code), ['600036'])
})

test('快照：引用单元 = 正文锚 → 图示 → 课件并集，按引用顺序去重；摘录给整段转写', { skip }, async () => {
  const seeded = await seedCourse('引用并集课', { body: true })
  const figureUnitId = await seedUnit(seeded.courseId, seeded.assetId, '图引单元：一四年七月底讲师判断底部。', 'figure')
  const widgetUnitId = await seedUnit(seeded.courseId, seeded.assetId, '课件引单元：' + '长'.repeat(700), 'widget')
  await query(
    `INSERT INTO figures (id, course_id, section_id, kind, caption, unit_id, sec)
     VALUES ($1, $2, $3, 'keyframe', '底部判断', $4, 60)`,
    [newId('figure'), seeded.courseId, SECTION_ID, figureUnitId],
  )
  await seedWidget(seeded.courseId, { specVersion: 1, citations: [widgetUnitId, seeded.unitId], question: 'Q' })

  const snapshot = await loadQualitySnapshot(seeded.courseId, SECTION_ID)
  assert.ok(snapshot)
  assert.deepEqual(
    snapshot.units.map((u) => u.id),
    [seeded.unitId, figureUnitId, widgetUnitId],
    '正文锚优先，其后图示、课件引用；重复引用只算一次',
  )
  assert.equal(snapshot.units[0]?.excerpt, '讲师在周线图上逐笔画出趋势线，讲解高低点抬升的判断依据。', '短单元全文给足')
  assert.equal(snapshot.units[2]?.excerpt.length, 600, '摘录上限 600 字（证据单元全文通常 300~560 字）')
  assert.equal(snapshot.units[1]?.teachingPoints.length, 0)
  assert.deepEqual(snapshot.widgets[0]?.unitIds, [widgetUnitId, seeded.unitId], '课件摘要带引用单元')
})

test('快照：引用单元超过 20 个按引用顺序截断；别课的单元 id 不进快照', { skip }, async () => {
  const seeded = await seedCourse('引用截断课', { body: true })
  const many = []
  for (let index = 0; index < 23; index += 1) many.push(await seedUnit(seeded.courseId, seeded.assetId, `单元 ${index}`, `many-${index}`))
  await seedWidget(seeded.courseId, { specVersion: 1, citations: ['su_0000000000000000', ...many], question: 'Q' })

  const snapshot = await loadQualitySnapshot(seeded.courseId, SECTION_ID)
  assert.ok(snapshot)
  // 引用顺序：正文锚 → 别课 id → 23 个本课单元；截断（20）在课程过滤之前，别课 id 占一个名额后滤掉 → 进快照 19 个。
  assert.deepEqual(snapshot.units.map((u) => u.id), [seeded.unitId, ...many.slice(0, 18)])
})

test('快照：正文 DSL 语法错不炸（正文锚取空，图示引用的单元照常进快照，复核员照常判正文）', { skip }, async () => {
  const seeded = await seedCourse('坏正文课', { body: true })
  await query(`UPDATE sections SET body = '# 标题\n:::figure id="未闭合' WHERE course_id = $1`, [seeded.courseId])
  const snapshot = await loadQualitySnapshot(seeded.courseId, SECTION_ID)
  assert.ok(snapshot)
  assert.deepEqual(snapshot.units.map((u) => u.id), [seeded.unitId], '种子图的 unit_id 引用不依赖正文解析')
})

test('复核：结果落 sections.quality，工作区节行带 quality（右栏同一数据源）', { skip }, async () => {
  const seeded = await seedCourse('复核落库课', { body: true })
  const { fetchImpl } = scriptedFetch([GOOD_OUTPUT])
  const record = await evaluateSectionQualityInternal(seeded.courseId, SECTION_ID, { fetchImpl })

  assert.equal(record.error, null)
  assert.ok(record.result)
  assert.equal(record.result.rubricVersion, RUBRIC_VERSION)
  assert.equal(record.result.passed, false, 'prose 2 分：单维 < 3 不放行')
  assert.equal(record.result.issues[0]?.location, 'L3')

  const row = await qualityRow(seeded.courseId)
  assert.deepEqual(row?.quality, JSON.parse(JSON.stringify(record)))

  const workspace = await getProductionWorkspaceInternal(seeded.courseId)
  const sectionRow = workspace.sections.find((s) => s.sectionId === SECTION_ID)
  assert.equal(sectionRow?.quality?.mean, record.result.mean)
  assert.equal(sectionRow?.quality?.passed, false)
})

test('存量量表记录（≤ v7 五维）工作区照常带出——升维后已评分的节不能变「未复核」', { skip }, async () => {
  const seeded = await seedCourse('存量量表课', { body: true })
  await query(
    `UPDATE sections SET quality = $3::jsonb WHERE course_id = $1 AND section_id = $2`,
    [
      seeded.courseId,
      SECTION_ID,
      JSON.stringify({
        result: {
          rubricVersion: 7,
          model: 'Mock/mock-quality',
          scores: { prose: 4, teaching: 3, figures: 4, interactives: 3, grounding: 4 },
          mean: 3.6,
          passed: true,
          flagged: false,
          reviseRounds: 0,
          issues: [],
          judgedAt: '2026-12-24T02:16:00.000Z',
        },
        error: null,
      }),
    ],
  )

  const workspace = await getProductionWorkspaceInternal(seeded.courseId)
  const sectionRow = workspace.sections.find((s) => s.sectionId === SECTION_ID)
  assert.equal(sectionRow?.quality?.rubricVersion, 7)
  assert.equal(sectionRow?.quality?.mean, 3.6)
  assert.equal(sectionRow?.quality?.scores.presentation, undefined)
  assert.equal(sectionRow?.quality?.scores.grounding, 4)
})

test('复核：复评覆盖最新一次', { skip }, async () => {
  const seeded = await seedCourse('复评覆盖课', { body: true })
  const first = await evaluateSectionQualityInternal(seeded.courseId, SECTION_ID, { fetchImpl: scriptedFetch([GOOD_OUTPUT]).fetchImpl })
  assert.equal(first.result?.passed, false)
  const better = JSON.stringify({ scores: { prose: 5, teaching: 5, figures: 5, interactives: 5, grounding: 5, presentation: 5 }, issues: [] })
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
  const other: SessionUser = { id: 'usr_0000000000000002', username: 'other', role: 'producer', displayName: null, courseAccess: true }
  await assert.rejects(
    () => evaluateSectionQuality(other, seeded.courseId, SECTION_ID),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  )
  const operator: SessionUser = { id: 'usr_0000000000000003', username: 'op', role: 'operator', displayName: null, courseAccess: true }
  await assert.rejects(
    () => evaluateSectionQuality(operator, seeded.courseId, SECTION_ID),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  )
  const admin: SessionUser = { id: 'usr_0000000000000004', username: 'admin', role: 'admin', displayName: null, courseAccess: true }
  const record = await evaluateSectionQuality(admin, seeded.courseId, SECTION_ID, {
    fetchImpl: scriptedFetch([GOOD_OUTPUT]).fetchImpl,
  })
  assert.ok(record.result)
})

// ---------------------------------------------------------------- 门禁（submit_review 硬校验之后、翻 complete 之前）

const SCORES = { prose: 2, teaching: 3, figures: 4, interactives: 3, grounding: 4, presentation: 3 }
const qualityFixture = (patch: Partial<SectionQuality> = {}): SectionQuality => ({
  rubricVersion: RUBRIC_VERSION,
  model: 'Test/test-model',
  scores: SCORES,
  mean: 3.2,
  passed: false,
  flagged: false,
  reviseRounds: 1,
  issues: [],
  judgedAt: new Date().toISOString(),
  ...patch,
})
const failGate = (courseId: string) => runQualityGate(courseId, SECTION_ID, { fetchImpl: scriptedFetch([GOOD_OUTPUT]).fetchImpl })
const passGate = (courseId: string) => runQualityGate(courseId, SECTION_ID, { fetchImpl: scriptedFetch([PASS_OUTPUT]).fetchImpl })
const savedResult = async (courseId: string): Promise<SectionQuality> => {
  const quality = (await qualityRow(courseId))?.quality
  assert.ok(quality, '有复核记录')
  return quality.result as SectionQuality
}

test('门禁轮次：只有判了返工的记录算在途；放行 / 标记过的重新起算', () => {
  assert.equal(reviseRoundOf(null), 0)
  assert.equal(reviseRoundOf(qualityFixture()), 1)
  assert.equal(reviseRoundOf(qualityFixture({ passed: true })), 0)
  assert.equal(reviseRoundOf(qualityFixture({ flagged: true })), 0)
})

test('门禁问题清单：按维度分数从低到高、最多 5 条；空清单给自查指引', () => {
  const issues = Array.from({ length: 6 }, (_, index) => ({
    dimension: index === 0 ? ('prose' as const) : ('teaching' as const),
    location: `L${index + 1}`,
    problem: `问题 ${index}`,
    suggestion: `建议 ${index}`,
  }))
  const text = renderGateIssues(qualityFixture({ issues }))
  assert.ok(text.indexOf('[正文教材感] L1') < text.indexOf('[教学完整性与深度] L2'), '分数最低的维度排前')
  assert.match(text, /另有 1 条/)
  assert.match(renderGateIssues(qualityFixture({ issues: [] })), /复核员没给出具体问题/)
})

test('门禁：首评达标 → 放行，reviseRounds=0 落库', { skip }, async () => {
  const seeded = await seedCourse('门禁首评达标课', { body: true })
  const verdict = await passGate(seeded.courseId)
  assert.equal(verdict.kind, 'pass')
  const result = await savedResult(seeded.courseId)
  assert.equal(result.passed, true)
  assert.equal(result.flagged, false)
  assert.equal(result.reviseRounds, 0)
})

test('门禁：首评不达标 → 返工一轮：REVIEW 软评审串带问题清单，落 reviseRounds=1', { skip }, async () => {
  const seeded = await seedCourse('门禁返工课', { body: true })
  const verdict = await failGate(seeded.courseId)
  assert.equal(verdict.kind, 'revise')
  if (verdict.kind !== 'revise') return
  assert.match(verdict.review, /^REVIEW: 质量复核未达标（均分 3\.2 \/ 5/)
  assert.match(verdict.review, /\[正文教材感\] L3：口语碎片 → 改成完整陈述句/)
  assert.match(verdict.review, /不计熔断、不挂起/)
  assert.equal(verdict.quality.passed, false)
  assert.equal(verdict.quality.flagged, false)
  assert.equal(verdict.quality.reviseRounds, 1)
  const saved = await savedResult(seeded.courseId)
  assert.equal(saved.flagged, false)
  assert.equal(saved.reviseRounds, 1)
  assert.deepEqual(saved.issues, verdict.quality.issues)
})

test('门禁：返工后仍不达标 → 放行并标记 flagged（reviseRounds 仍记 1）', { skip }, async () => {
  const seeded = await seedCourse('门禁标记课', { body: true })
  await failGate(seeded.courseId)
  const verdict = await failGate(seeded.courseId)
  assert.equal(verdict.kind, 'flagged')
  if (verdict.kind === 'flagged') assert.equal(verdict.quality.flagged, true)
  const saved = await savedResult(seeded.courseId)
  assert.equal(saved.flagged, true)
  assert.equal(saved.passed, false)
  assert.equal(saved.reviseRounds, 1)

  const workspace = await getProductionWorkspaceInternal(seeded.courseId)
  assert.equal(workspace.sections.find((s) => s.sectionId === SECTION_ID)?.quality?.flagged, true, '右栏同一数据源')
})

test('门禁：返工后达标 → 放行，reviseRounds=1 记已返工一轮', { skip }, async () => {
  const seeded = await seedCourse('门禁返工达标课', { body: true })
  await failGate(seeded.courseId)
  const verdict = await passGate(seeded.courseId)
  assert.equal(verdict.kind, 'pass')
  const saved = await savedResult(seeded.courseId)
  assert.equal(saved.passed, true)
  assert.equal(saved.flagged, false)
  assert.equal(saved.reviseRounds, 1)
})

test('门禁：已标记的节重产后重新起算——再不达标先返工，不直接标记', { skip }, async () => {
  const seeded = await seedCourse('门禁重产课', { body: true })
  await failGate(seeded.courseId)
  await failGate(seeded.courseId)
  assert.equal((await savedResult(seeded.courseId)).flagged, true)
  const again = await failGate(seeded.courseId)
  assert.equal(again.kind, 'revise')
  if (again.kind === 'revise') assert.equal(again.quality.flagged, false)
})

test('门禁：复核员出错 → 跳过不抛，记录 error、result 置空', { skip }, async () => {
  const seeded = await seedCourse('门禁复核员出错课', { body: true })
  const verdict = await runQualityGate(seeded.courseId, SECTION_ID, {
    fetchImpl: scriptedFetch(['不是 JSON', '{"scores":']).fetchImpl,
  })
  assert.equal(verdict.kind, 'skipped')
  const record = (await qualityRow(seeded.courseId))?.quality as { result: unknown; error: string | null }
  assert.equal(record.result, null)
  assert.match(String(record.error), /两次都无法解析/)
})
