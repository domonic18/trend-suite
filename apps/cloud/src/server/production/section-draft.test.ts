import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { DSL_VERSION } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { approvePlan } from '@/server/content/plans/service'
import { buildSkeleton, parseOutline } from '@/server/content/plans/outline'
import { glossaryOf, validateConceptMap } from '@/server/content/plans/concepts'
import * as plansRepo from '@/server/content/plans/repo'
import { runWorkerOnce, workerId } from '@/server/pipeline/jobs/worker'
import { workerHandlers } from '@/server/worker-handlers'
import { createModelEntry, updateTaskBinding } from '@/server/models/service'
import { getSectionContent } from '@/server/content/textbook/section-content'
import * as textbookRepo from '@/server/content/textbook/repo'
import { listSections } from './repo'
import { startMockLlm, mockUnitIdFor, type MockLlm } from './mock-llm'
import { startMockQuotes, type MockQuotes } from '@/server/content/quotes/mock-quotes'

/**
 * 正文工具（arch/05 §6 节级 Agent）：概念表外术语的正文被复检拦截并说明原因，
 * 模型同对话自纠（REJECTED → 修正版重写），一次运行内追平落库
 * （body_status='draft'）；content 视图内联证据单元与图示，事实锚点可回溯
 * （UI 渲染在浏览器走查）。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'
process.env.MEDIA_UPLOAD_SECRET = 'test-secret-for-figure-frame-signing'

const mock: MockLlm = await startMockLlm()
const quotesMock: MockQuotes = await startMockQuotes()
process.env.MARKET_QUOTES_BASE_URL = quotesMock.url
after(async () => {
  await mock.close()
  await quotesMock.close()
})

before(async () => {
  if (url) await resetTestDatabase()
  const entry = await createModelEntry({
    name: '正文占位模型',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'openai',
    model: 'test-model',
    baseUrl: mock.url,
    apiKey: 'sk-test-key',
  })
  await updateTaskBinding({ task: 'content.section_agent', primaryModelId: entry.id, backupModelId: null })
})

const OUTLINE_TEXT = ['第一章 什么是趋势', '1. 趋势的定义', '2. 级别的概念'].join('\n')

/** 引用未收录案例股的正文：其余全部合规，唯独 [[stock:601318|中国平安]] 不在本节案例股清单内。 */
const BAD_DRAFT = [
  '# 1. 趋势的定义',
  '',
  '趋势是价格运行的方向：高点与低点依次抬升为多头，依次下移为空头。这是本节最核心的概念，讲师在原片 [[unit:__UNIT__|原片演示]] 中逐笔画出了这条主线，判断依据是高低点序列而不是主观感受。',
  '',
  ':::sidenote title=趋势',
  '价格运行方向，由高低点序列刻画。',
  ':::',
  '',
  '实例：[[stock:601318|中国平安]] 2023 年周线重心逐级上移，回调不破前低，是教科书式的多头趋势样本，讲解见 [[unit:__UNIT__|原片对照]]。',
  '',
  '检查清单：周期是否一致；高低点是否依次抬升；量能是否配合；级别之间是否互相印证，四个问题逐一过。',
  '',
  '常见误用：把日内波动当趋势反转，或在两个级别信号冲突时强行入场——级别混看是初学者最常踩的坑，务必先定级别再看方向。',
].join('\n')

async function seedApprovedCourse(name: string): Promise<{ teacherId: string; username: string; courseId: string; sectionIds: string[] }> {
  const username = `laoshi-${randomBytes(4).toString('hex')}`
  const teacher = await createAccount({ username, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(teacher.id, name)

  const outline = parseOutline(OUTLINE_TEXT)
  const { skeleton } = buildSkeleton(
    outline,
    outline.nodes.map((node) => ({ nodeId: node.id, matchScore: 0.9 })),
  )
  const normalized = validateConceptMap({
    concepts: [
      { name: '趋势', aliases: [], definition: '价格运行方向' },
      { name: '级别', aliases: [], definition: '时间尺度' },
    ],
    edges: [{ from: '级别', to: '趋势', kind: 'prerequisite' }],
  })
  await plansRepo.insertPlan({
    id: newId('plan'),
    courseId: course.id,
    version: await plansRepo.nextPlanVersion(course.id),
    status: 'draft',
    origin: 'initial',
    createdBy: teacher.id,
    skeleton,
    conceptMap: normalized.conceptMap,
    glossary: glossaryOf(normalized.conceptMap),
    sectionPlan: { lessons: [] },
    violations: [],
  })
  await approvePlan(teacher, course.id)

  const assetId = newId('mediaAsset')
  await query(
    `INSERT INTO media_assets (id, course_id, original_name, source_path, status, duration_s)
     VALUES ($1, $2, 'seed.mp4', 'sources/x/source', 'ready', 120)`,
    [assetId, course.id],
  )
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, visual_desc)
     VALUES ($1, $2, $3, 20000, 50000, '讲师在周线图上逐笔画出趋势线，讲解高低点抬升的判断依据。', '讲师手绘趋势线')`,
    [mockUnitIdFor(course.id), course.id, assetId],
  )
  await query(
    `INSERT INTO media_frames (id, asset_id, at_ms, path) VALUES ($1, $2, 30000, 'frames/seed/30000.jpg')`,
    [newId('mediaFrame'), assetId],
  )

  const sections = await listSections(course.id)
  return { teacherId: teacher.id, username, courseId: course.id, sectionIds: sections.map((s) => s.section_id) }
}

test('非法个股锚被拦：拒绝原因回对话、同对话自纠追平、一次运行完成', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('正文复检课')
  const sectionId = sectionIds[0] ?? ''
  const unitId = mockUnitIdFor(courseId)

  // 第一版正文用了不在案例股清单内的 601318：复检拒绝（stock_not_in_list），
  // 第二版（mock 默认合规草稿）落库——同一对话内完成，不烧节级外层重试。
  mock.rejectFor = {
    sectionId,
    tool: 'write_section_draft',
    times: 1,
    product: { markdown: BAD_DRAFT.replaceAll('__UNIT__', unitId) },
  }
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)

    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.status, 'complete', '自纠成功后整节 complete')
    assert.equal(section?.run_attempts, 1, '拒绝在对话内消化：一次运行完成')
    assert.equal(section?.body_status, 'draft', '修正后的正文追平落库')
    const row = await query<{ body: string | null; dsl_version: number | null }>(
      `SELECT body, dsl_version FROM sections WHERE course_id = $1 AND section_id = $2`,
      [courseId, sectionId],
    )
    assert.equal(row[0]?.dsl_version, DSL_VERSION)
    assert.ok(!String(row[0]?.body ?? '').includes('601318'), '落库的是修正稿，不是被拒稿')
    assert.ok(
      mock.calls.some((call) => JSON.stringify(call.body).includes('601318')),
      '坏稿确实发到过服务端（拒绝链路真实发生）',
    )
  } finally {
    mock.rejectFor = null
  }
})

/** 证据锚写成单括号的正文（生产实案 2026-12-17 对照课重跑：模型整节单括号）：其余合规。 */
const LOOSE_DRAFT = [
  '# 1. 趋势的定义',
  '',
  '趋势是价格运行的方向：高点与低点依次抬升为多头，依次下移为空头。这是本节最核心的概念，讲师在原片 [unit:__UNIT__|原片演示] 中逐笔画出了这条主线，判断依据是高低点序列而不是主观感受。',
  '',
  '__MOCK_FIGURE_BLOCKS__',
  '',
  ':::sidenote title=趋势',
  '价格运行方向，由高低点序列刻画。',
  ':::',
  '',
  '实例：[[stock:600519|贵州茅台]] 2023 年周线重心逐级上移，回调不破前低，是教科书式的多头趋势样本，讲解见 [unit:__UNIT__|原片对照]。',
  '',
  '检查清单：周期是否一致；高低点是否依次抬升；量能是否配合；级别之间是否互相印证，四个问题逐一过。',
  '',
  '常见误用：把日内波动当趋势反转，或在两个级别信号冲突时强行入场——级别混看是初学者最常踩的坑，务必先定级别再看方向。',
].join('\n')

test('单括号证据锚不拒：落库即规范形 [[unit:…]]，工具结果告知模型改写处数', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('单括号锚课')
  const sectionId = sectionIds[0] ?? ''
  const unitId = mockUnitIdFor(courseId)

  // 以前语法不认、校验器也不拦：内部 id 原样露给学员，复核快照漏收这些引用单元。
  mock.rejectFor = {
    sectionId,
    tool: 'write_section_draft',
    times: 1,
    product: { markdown: LOOSE_DRAFT.replaceAll('__UNIT__', unitId) },
  }
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)

    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.status, 'complete', '单括号锚不是拒绝理由：一次运行完成')
    assert.equal(section?.run_attempts, 1)
    const row = await query<{ body: string | null }>(`SELECT body FROM sections WHERE course_id = $1 AND section_id = $2`, [
      courseId,
      sectionId,
    ])
    const body = String(row[0]?.body ?? '')
    assert.ok(body.includes(`[[unit:${unitId}|原片演示]]`), '落库的是规范形')
    assert.ok(!/(^|[^\[])\[unit:/.test(body), '库里不留单括号')
    assert.ok(
      mock.calls.some((call) => JSON.stringify(call.body).includes('已把 2 处单括号证据锚规范为')),
      '工具结果告知模型改写处数',
    )
  } finally {
    mock.rejectFor = null
  }
})

test('content 视图：证据单元内联、图示带签名地址、案例股可回溯（验收②服务端半边）', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('正文视图课')
  assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
  const teacher = { id: 'x', username: 'x', role: 'admin' } as never
  const { content } = await getSectionContent(teacher, courseId, sectionIds[0] ?? '')
  const unitId = mockUnitIdFor(courseId)

  assert.equal(content.bodyStatus, 'draft')
  assert.ok(content.body?.includes('趋势的定义'))
  assert.equal(content.dslVersion, DSL_VERSION)

  // [[unit:]] 锚解析出的单元：时间窗与转写可回溯
  assert.ok(content.units.some((u) => u.id === unitId && u.startMs === 20000 && u.endMs === 50000))
  assert.ok(content.units.every((u) => u.playable === false), '素材未产出 HLS → 不可播标志')

  // 三路图示落库形态：generated 因未绑模型被剔除，只剩 keyframe + diagram
  assert.equal(content.figures.length, 2)
  const keyframe = content.figures.find((f) => f.kind === 'keyframe')
  assert.ok(keyframe?.url?.includes('sig='), '帧地址带短时签名')
  assert.ok(keyframe?.sec === 30)
  const diagram = content.figures.find((f) => f.kind === 'diagram')
  assert.ok(diagram?.svg?.includes('<svg'))

  // 个股锚可回溯到本节案例股清单
  assert.ok(content.caseStocks.some((stock) => stock.code === '600519'))
})

test('textbookRepo：正文与拒绝态的存取语义', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('正文存取课')
  const sectionId = sectionIds[0] ?? ''
  const before = await textbookRepo.findSectionContent(courseId, sectionId)
  assert.equal(before?.body_status, 'none')
  await textbookRepo.saveSectionBody({ courseId, sectionId, dslVersion: 1, body: '# 1. 趋势的定义' })
  const draft = await textbookRepo.findSectionContent(courseId, sectionId)
  assert.equal(draft?.body_status, 'draft')
  assert.equal(draft?.dsl_version, 1)
  await textbookRepo.saveSectionBodyRejected({ courseId, sectionId, body: '# 1. 趋势的定义', dslVersion: 1 })
  const rejected = await textbookRepo.findSectionContent(courseId, sectionId)
  assert.equal(rejected?.body_status, 'rejected')
})
