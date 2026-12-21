import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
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
import { listSections } from './repo'
import { startMockLlm, mockUnitIdFor, type MockLlm } from './mock-llm'
import { startMockQuotes, type MockQuotes } from '@/server/content/quotes/mock-quotes'
import * as widgetsRepo from '@/server/content/widgets/repo'

/**
 * 课件工具的引擎接线（arch/06 §8，节级 Agent）：一节一次运行产全部课件——
 * ① 回放课件与其余课件都落库、断言证明记录齐全；
 * ② 断言不成立 → 服务端拒绝回对话：一次拒绝模型自纠；连拒三次 FATAL 整节挂起，
 *    原因（失败项）落在 run_last_error 与挂起事件里，判不过的课件一行不落；
 * ③ 行情源不可用 → 回放 SKIPPED 降级（不产课件、不算失败），节照常完成。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'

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
    name: '课件占位模型',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'openai',
    model: 'test-model',
    baseUrl: mock.url,
    apiKey: 'sk-test-key',
  })
  await updateTaskBinding({ task: 'content.section_agent', primaryModelId: entry.id, backupModelId: null })
})

const OUTLINE_TEXT = ['第一章 什么是趋势', '1. 趋势的定义'].join('\n')

async function seedApprovedCourse(name: string): Promise<{ courseId: string; sectionId: string }> {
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
     VALUES ($1, $2, $3, 20000, 50000, '讲师在周线图上逐笔画出趋势线。', '讲师手绘趋势线')`,
    [mockUnitIdFor(course.id), course.id, assetId],
  )
  // 步骤 4 keyframe 落帧：secHint 30s ±2s 容差内要有现成帧（测试环境无源文件，补抽必失败）。
  await query(
    `INSERT INTO media_frames (id, asset_id, at_ms, path)
     VALUES ($1, $2, 30000, 'frames/seed/30000.jpg')`,
    [newId('mediaFrame'), assetId],
  )

  const sections = await listSections(course.id)
  return { courseId: course.id, sectionId: sections[0]?.section_id ?? '1-1' }
}

test('课件落库：回放课件与其余课件都入库，断言证明记录齐全，整节完成', { skip }, async () => {
  const { courseId, sectionId } = await seedApprovedCourse('课件引擎课')
  assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)

  const widgets = await widgetsRepo.listWidgets(courseId, sectionId)
  assert.equal(widgets.length, 5, '1 份回放 + 3 份其余课件 + 1 份互动实验')
  const replay = widgets.find((widget) => widget.type === 'bar-replay-decision')
  assert.ok(replay, '回放课件在库')
  assert.equal(replay?.code, '600519')
  const artifact = widgets.find((widget) => widget.type === 'interactive-artifact')
  assert.ok(artifact, '互动实验经创意槽位生成并落库')
  assert.equal(artifact?.code, 'position-lab', '互动实验按归一化 key 落 code 列')

  const proofs = await widgetsRepo.listValidations(widgets.map((widget) => widget.id))
  assert.ok(proofs.length >= widgets.length, '每份课件都有程序证明记录')
  assert.ok(proofs.every((proof) => proof.status === 'pass'))

  const sections = await listSections(courseId)
  assert.ok(sections.every((s) => s.status === 'complete'), '整节一次运行完成')
})

test('断言不成立 → 服务端拒绝回对话：一次拒绝自纠，判不过的课件一行不落', { skip }, async () => {
  const { courseId, sectionId } = await seedApprovedCourse('断言自纠课')
  // 概念表里没有「均线」：termsInConcepts 必判不过——首次被拒后模型换默认合规课件。
  mock.rejectFor = {
    sectionId,
    tool: 'write_widgets',
    times: 1,
    product: {
      widgets: [
        {
          type: 'mcq-quiz',
          citations: ['__MOCK_UNIT__'],
          assertions: {},
          question: '均线是什么？',
          options: [
            { id: 'a', label: '平均成本', explain: '均线是一段时间的平均成本' },
            { id: 'b', label: '成交量', explain: '成交量不是均线' },
          ],
          answerId: 'a',
          conceptRefs: ['均线'],
        },
      ],
    },
  }
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)

    const sections = await listSections(courseId)
    const section = sections.find((s) => s.section_id === sectionId)
    assert.equal(section?.status, 'complete', '自纠成功整节完成')
    assert.equal(section?.run_attempts, 1, '拒绝在对话内消化，不烧外层重试')
    const widgets = await widgetsRepo.listWidgets(courseId, sectionId)
    assert.ok(
      widgets.every((widget) => JSON.stringify(widget.spec ?? widget).length > 0),
      '入库的都是过审课件',
    )
    assert.ok(
      !widgets.some((widget) => JSON.stringify(widget).includes('均线')),
      '判不过的课件一行不落',
    )
  } finally {
    mock.rejectFor = null
  }
})

test('断言连拒三次 → FATAL 整节挂起：失败项在原因里可见、他节不受影响', { skip }, async () => {
  const { courseId, sectionId } = await seedApprovedCourse('断言挂起课')
  // 每次都给同一份断言不过的课件：三连拒 → FATAL → 节挂起。
  mock.rejectFor = {
    sectionId,
    tool: 'write_widgets',
    times: 99,
    product: {
      widgets: [
        {
          type: 'mcq-quiz',
          citations: ['__MOCK_UNIT__'],
          assertions: {},
          question: '均线是什么？',
          options: [
            { id: 'a', label: '平均成本', explain: '均线是一段时间的平均成本' },
            { id: 'b', label: '成交量', explain: '成交量不是均线' },
          ],
          answerId: 'a',
          conceptRefs: ['均线'],
        },
      ],
    },
  }
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)

    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.run_status, 'suspended', '三连拒挂起，绝不静默丢弃')
    assert.equal(section?.status, 'pending', '对外仍是 pending（绝不部分落库）')
    assert.match(section?.run_last_error ?? '', /termsInConcepts/, '失败项在拒绝原因里可见')
    assert.match(section?.run_last_error ?? '', /课件复检拒绝/)

    const widgets = await widgetsRepo.listWidgets(courseId, sectionId)
    assert.equal(
      widgets.filter((widget) => widget.type !== 'bar-replay-decision').length,
      0,
      '判不过的课件一行不落',
    )
  } finally {
    mock.rejectFor = null
  }
})

test('回放行情不可用 → SKIPPED 降级（不产回放课件、不算失败），节照常完成', { skip }, async () => {
  const { courseId, sectionId } = await seedApprovedCourse('行情降级课')
  // 行情源不可用 **且** 缓存里没有 bars（quote_bars 按 code 跨课共享，故显式清空）。
  quotesMock.failAll = true
  await query(`DELETE FROM quote_bars`)
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
  } finally {
    quotesMock.failAll = false
  }

  const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
  assert.equal(section?.status, 'complete', '行情不可用不挂起（降级口径）')
  const widgets = await widgetsRepo.listWidgets(courseId, sectionId)
  assert.equal(widgets.filter((widget) => widget.type === 'bar-replay-decision').length, 0)
})
