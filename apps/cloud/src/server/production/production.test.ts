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
import { findJobByCourse } from '@/server/pipeline/jobs/repo'
import { createModelEntry, updateTaskBinding } from '@/server/models/service'
import { HttpError } from '@/server/lib/http'
import {
  getProductionBoard,
  getProductionBoardInternal,
  resumeProductionInternal,
  retryProductionSectionInternal,
  stopProductionInternal,
} from './service'
import { listSections } from './repo'
import { SECTION_LLM_MAX_TOKENS } from './limits'
import { startMockLlm, mockUnitIdFor, type MockLlm } from './mock-llm'
import { startMockQuotes, type MockQuotes } from '@/server/content/quotes/mock-quotes'
import { JOB_KIND } from '@/server/pipeline/jobs/kinds'

/**
 * 节级生产验收（docs/plan 去九步化）：
 * ① 批准后自动起跑（只播种 sections 行 + job 入队；一节一次 Agent 自主完成全部产物）
 * ② 工具拒绝自纠：坏产物 REJECTED 回对话，模型同对话修正，不烧外层重试
 * ③ 三连拒挂起：进度保留、原因可见、他节不受影响、重试可恢复
 * ④ 两课并行互不阻塞；终态无部分产物（对外只认 sections.status=complete）
 * 另补：可重试错误按节自动重试（attempts 上限后挂起）、统一输出预算、
 * production_tasks 停写（九步状态机已拆除）。
 * 停止/继续（工具边界中止）在本文件后半；杀进程续跑独立文件 crash.test.ts。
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
    name: '节级占位模型',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'openai',
    model: 'test-model',
    baseUrl: mock.url,
    apiKey: 'sk-test-key',
  })
  await updateTaskBinding({ task: 'content.section_agent', primaryModelId: entry.id, backupModelId: null })
})

const OUTLINE_TEXT = ['第一篇 总论', '第一章 什么是趋势', '1. 趋势的定义', '2. 级别的概念'].join('\n')

async function seedApprovedCourse(
  name: string,
): Promise<{ teacherId: string; username: string; courseId: string; sectionIds: string[] }> {
  const username = `laoshi-${randomBytes(4).toString('hex')}`
  const teacher = await createAccount({ username, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(teacher.id, name)

  const outline = parseOutline(OUTLINE_TEXT)
  // 看板大纲树的树源是 courses.outline / outline_text（真实链路里由提交目标与
  // 目录写入）；直插 plan 的验收助手也要写上这一步，树源才是完整的。
  await plansRepo.updateCoursePlanInput(course.id, {
    goal: '学会看盘',
    outlineText: OUTLINE_TEXT,
    outline,
  })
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

  // 产物依赖素材证据单元：种子一个 ready 素材 + 一条 source unit + 30s 处一帧
  //（keyframe secHint 30s ±2s 容差内要有现成帧，测试环境源文件不存在补抽必失败）。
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
    `INSERT INTO media_frames (id, asset_id, at_ms, path)
     VALUES ($1, $2, 30000, 'frames/seed/30000.jpg')`,
    [newId('mediaFrame'), assetId],
  )

  const sections = await listSections(course.id)
  return { teacherId: teacher.id, username, courseId: course.id, sectionIds: sections.map((s) => s.section_id) }
}

async function assertCourseDone(courseId: string): Promise<void> {
  const sections = await listSections(courseId)
  assert.ok(sections.length > 0)
  assert.ok(sections.every((s) => s.status === 'complete'), '所有节 complete')
  assert.ok(sections.every((s) => s.run_status === 'complete'), '运行态与对外状态同步翻 complete')
}

async function productionTaskCount(courseId: string): Promise<number> {
  const rows = await query<{ count: string }>(
    `SELECT COUNT(*)::int AS count FROM production_tasks WHERE course_id = $1`,
    [courseId],
  )
  return Number(rows[0]?.count ?? 0)
}

test('验收① 批准即起跑：只播种 sections 行，一次 Agent 运行产全物，九步任务行不再写', { skip }, async () => {
  const { courseId } = await seedApprovedCourse('验收一课')

  const sections = await listSections(courseId)
  assert.equal(sections.length, 2)
  assert.ok(sections.every((s) => s.status === 'pending' && s.run_status === 'pending'), '播种全 pending')
  assert.equal(await productionTaskCount(courseId), 0, '九步逐步行停写：不再预插任务')
  const job = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
  assert.equal(job?.status, 'queued')

  assert.equal(await runWorkerOnce(workerId()), true)
  await assertCourseDone(courseId)

  const board = await getProductionBoard(
    { id: 'x', username: 'x', role: 'admin' } as never,
    courseId,
  )
  assert.ok(board.sections.every((s) => s.status === 'complete'))
  for (const section of board.sections) {
    assert.ok(section.counts.caseStocks >= 2, '案例股 ≥2')
    assert.ok(section.counts.figures >= 1, '图示 ≥1')
    assert.ok(section.counts.widgets >= 1, '其余课件 ≥1')
    assert.ok(section.counts.replayWidgets >= 1, '回放课件 ≥1')
    assert.ok(section.counts.bodyChars > 0, '正文已落库')
    assert.equal(section.reviewVerdict, 'pass', '评审放行落 placeholder')
  }
  // 节级模型调用有账本（一节一轮 ≥6 次调用，两节 ≥12）。
  const runCounts = await query<{ count: string }>(
    `SELECT COUNT(*)::int AS count FROM ai_runs WHERE ref_type = 'production_section'`,
  )
  assert.ok(Number(runCounts[0]?.count ?? 0) >= 12, '节级 Agent 调用有账本')
})

test('输出预算统一按节下发：出站 max_tokens 是节级预算，不是通道默认', { skip }, async () => {
  const { courseId } = await seedApprovedCourse('预算一课')
  const before = mock.calls.length
  assert.equal(await runWorkerOnce(workerId()), true)
  await assertCourseDone(courseId)

  const bodies = mock.calls
    .slice(before)
    .map((call) => call.body as { max_tokens?: unknown })
    .filter((body) => typeof body.max_tokens === 'number')
  assert.ok(bodies.length > 0, '节级 Agent 有出站调用')
  assert.ok(
    bodies.every((body) => body.max_tokens === SECTION_LLM_MAX_TOKENS),
    `出站 max_tokens 统一 ${SECTION_LLM_MAX_TOKENS}（32K 上限，不再按步差异化）`,
  )
})

test('验收② 工具拒绝自纠：坏产物 REJECTED 回对话，同对话修正后落库，不烧节级重试', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('自纠一课')
  const sectionId = sectionIds[0] ?? ''
  // 概念表里没有「均线」：第一版正文被复检拒绝（term_not_in_concepts），第二版换好产物。
  mock.rejectFor = {
    sectionId,
    tool: 'write_section_draft',
    times: 1,
    product: {
      markdown: [
        '# 1. 趋势的定义',
        '',
        '趋势是价格运行的方向：高点与低点依次抬升为多头，依次下移为空头。这是本节最核心的概念，讲师在原片 [[unit:__MOCK_UNIT__|原片演示]] 中逐笔画出了这条主线，判断依据是高低点序列而不是主观感受。',
        '',
        ':::sidenote title=均线',
        '均价的连线，常被初学者当作趋势本身——这正是本节要纠正的误用。',
        ':::',
        '',
        '实例：[[stock:600519|贵州茅台]] 2023 年周线重心逐级上移，回调不破前低，是教科书式的多头趋势样本，讲解见 [[unit:__MOCK_UNIT__|原片对照]]。',
        '',
        '检查清单：周期是否一致；高低点是否依次抬升；量能是否配合；级别之间是否互相印证，四个问题逐一过。',
        '',
        '常见误用：把日内波动当趋势反转，或在两个级别信号冲突时强行入场——级别混看是初学者最常踩的坑，务必先定级别再看方向。',
      ].join('\n'),
    },
  }
  try {
    assert.equal(await runWorkerOnce(workerId()), true)
    await assertCourseDone(courseId)

    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.run_attempts, 1, '拒绝在对话内消化：一次运行完成，不烧外层重试')
    assert.equal(section?.body_status, 'draft', '修正后的正文落库')
    const body = await query<{ body: string | null }>(
      `SELECT body FROM sections WHERE course_id = $1 AND section_id = $2`,
      [courseId, sectionId],
    )
    assert.ok(!String(body[0]?.body ?? '').includes('均线'), '落库的是修正后的正文，不是被拒稿')
    // 对话流不出现节级失败事实（拒绝发生在工具结果里，不是 outer retry）。
    const failedEvents = await query<{ count: string }>(
      `SELECT COUNT(*)::int AS count FROM agent_messages m
         JOIN agent_threads t ON t.id = m.thread_id
        WHERE t.course_id = $1 AND m.role = 'event'
          AND m.payload->>'kind' IN ('section_failed', 'section_suspended')`,
      [courseId],
    )
    assert.equal(Number(failedEvents[0]?.count ?? 0), 0, '自纠成功不产生失败事件')
  } finally {
    mock.rejectFor = null
  }
})

test('验收③ 三连拒挂起：原因可见、他节不受影响；重试后追平', { skip }, async () => {
  const { teacherId, username, courseId, sectionIds } = await seedApprovedCourse('验收三课')
  const suspendedId = sectionIds[0] ?? ''
  mock.needsWorkFor = suspendedId
  const teacher = { id: teacherId, username, role: 'producer' } as never
  try {
    assert.equal(await runWorkerOnce(workerId()), true)
    const board = await getProductionBoard(teacher, courseId)
    const suspended = board.sections.find((s) => s.sectionId === suspendedId)
    const other = board.sections.find((s) => s.sectionId === sectionIds[1])
    assert.ok(suspended && other)
    assert.equal(suspended.status, 'pending', '挂起节对外仍是 pending（绝不部分落库）')
    assert.equal(suspended.runStatus, 'suspended', '挂起态在看板可见')
    assert.match(suspended.runLastError ?? '', /连续 3 次复检拒绝/, '三连拒原因可见')
    assert.match(suspended.runLastError ?? '', /submit_review/, '原因指名工具')
    assert.equal(other.status, 'complete', '他节不受影响')

    // 挂起事实入对话流，带 sectionId/sectionTitle（前端挂每节重试入口的依据）。
    const events = await query<{ payload: Record<string, unknown> }>(
      `SELECT m.payload FROM agent_messages m
         JOIN agent_threads t ON t.id = m.thread_id
        WHERE t.course_id = $1 AND m.role = 'event' AND m.payload->>'kind' = 'section_suspended'
          AND m.payload->>'sectionId' = $2`,
      [courseId, suspendedId],
    )
    assert.ok(events.length >= 1, 'section_suspended 事件落流')
    assert.equal(events[0]?.payload.sectionTitle, suspended.title)
    // 教师口径（arch/08 §6）：事件是人话——工序名与「已完成的部分已保留」在场，
    // 内部码与工具名不在场（精确原因只进 last_error 供重试提示词自纠）。
    const detail = String(events[0]?.payload.detail ?? '')
    assert.match(detail, /收尾自检/, '失败工序用人话')
    assert.match(detail, /已完成的部分已保留/, '挂起事件带成果保留说明')
    assert.doesNotMatch(detail, /[a-z]{2,}_[a-z]{2,}/, '事件不带内部码或工具名')

    // 小结卡：完成 1 挂起 1，挂起节 id 进 extra。
    const summary = await query<{ payload: Record<string, unknown> }>(
      `SELECT m.payload FROM agent_messages m
         JOIN agent_threads t ON t.id = m.thread_id
        WHERE t.course_id = $1 AND m.role = 'event' AND m.payload->>'kind' = 'production_completed'`,
      [courseId],
    )
    assert.ok(summary[0], '有本轮收尾事件')
    assert.equal(summary[0]?.payload.completed, 1)
    assert.equal(summary[0]?.payload.total, 2)
    assert.deepEqual(summary[0]?.payload.suspendedSectionIds, [suspendedId])
  } finally {
    mock.needsWorkFor = null
  }

  await retryProductionSectionInternal(courseId, suspendedId)
  const retried = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === suspendedId))
  assert.equal(retried?.run_status, 'pending', '重试把挂起节放回待产')
  assert.equal(retried?.run_attempts, 0, '重试清零尝试计数')
  assert.equal(retried?.run_last_error, null, '重试清空失败原因')
  assert.equal(await runWorkerOnce(workerId()), true)
  await assertCourseDone(courseId)
})

test('可重试错误按节自动重试：attempts 上限内回 pending 立即重跑，烧满挂起', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('重试分级课')
  const deadId = sectionIds[0] ?? ''
  mock.failSection = deadId
  try {
    assert.equal(await runWorkerOnce(workerId()), true)
    const rows = await listSections(courseId)
    const dead = rows.find((s) => s.section_id === deadId)
    const other = rows.find((s) => s.section_id === sectionIds[1])
    assert.equal(dead?.run_status, 'suspended', '模型连续不可用烧满 attempts 后挂起')
    assert.equal(dead?.run_attempts, 3, '尝试计数 3 次')
    assert.match(dead?.run_last_error ?? '', /injected failure/, '失败原因可见')
    assert.equal(other?.status, 'complete', '他节不受影响')
    const failedEvents = await query<{ count: string }>(
      `SELECT COUNT(*)::int AS count FROM agent_messages m
         JOIN agent_threads t ON t.id = m.thread_id
        WHERE t.course_id = $1 AND m.role = 'event' AND m.payload->>'kind' = 'section_failed'`,
      [courseId],
    )
    assert.ok(Number(failedEvents[0]?.count ?? 0) >= 2, '每次自动重试都留痕')
  } finally {
    mock.failSection = null
  }
  await retryProductionSectionInternal(courseId, deadId)
  assert.equal(await runWorkerOnce(workerId()), true)
  await assertCourseDone(courseId)
})

test('验收④ 两课并行：双 job 各自完整跑完互不污染', { skip }, async () => {
  const a = await seedApprovedCourse('并行课一')
  const b = await seedApprovedCourse('并行课二')

  const handled = await Promise.all([runWorkerOnce(`${workerId()}-a`), runWorkerOnce(`${workerId()}-b`)])
  assert.deepEqual(handled, [true, true])
  await assertCourseDone(a.courseId)
  await assertCourseDone(b.courseId)
  assert.equal(await productionTaskCount(a.courseId), 0)
  assert.equal(await productionTaskCount(b.courseId), 0)
})

test('验收⑤ 终态无部分产物：跑完的课程无 pending 节、无 running 残留，complete 节必过评审', { skip }, async () => {
  const finished = await query<{ id: string }>(
    `SELECT DISTINCT course_id AS id FROM sections WHERE run_status = 'complete'`,
  )
  const finishedIds = [...new Set(finished.map((r) => r.id))]
  assert.ok(finishedIds.length >= 4)
  const pendingLeft = await query<{ course_id: string }>(
    `SELECT DISTINCT course_id FROM sections WHERE status = 'pending' AND course_id = ANY($1::text[])`,
    [finishedIds],
  )
  assert.deepEqual(pendingLeft, [], '跑完的课程残留 pending 节')
  const orphanRunning = await query<{ course_id: string; section_id: string }>(
    `SELECT course_id, section_id FROM sections
      WHERE course_id = ANY($1::text[]) AND run_status = 'running'`,
    [finishedIds],
  )
  assert.deepEqual(orphanRunning, [], '跑完的课程残留 running 节')
  // 对外只认 complete：complete 节必有评审放行与正文。
  const halfBaked = await query<{ course_id: string; section_id: string }>(
    `SELECT s.course_id, s.section_id FROM sections s
      WHERE s.course_id = ANY($1::text[]) AND s.status = 'complete'
        AND (s.run_status <> 'complete' OR s.body IS NULL)`,
    [finishedIds],
  )
  assert.deepEqual(halfBaked, [], '存在没过评审却 complete 的部分产物节')
})

test('重试：内部动作只剩业务门禁——节不在挂起态 409（属主/角色在对话入口校验）', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('权限课')
  // 先消费 seedApprovedCourse 批准时入队的 job——本课还有制作任务在跑时，
  // 课程级互斥先挡（409），不碰节状态。
  assert.equal(await runWorkerOnce(workerId()), true)
  // 权限（属主 / 角色）统一在对话入口校验（agent-chat.requireChatActor）；
  // 这里是同一份实现的内部变体，只剩业务门禁：节不在挂起态 → 409。
  await assert.rejects(
    () => retryProductionSectionInternal(courseId, sectionIds[0] ?? ''),
    (err: unknown) =>
      err instanceof HttpError && err.status === 409 && err.code === 'production_not_retryable',
  )
})

// ---------------------------------------------------------------- 停止制作（教师端需求 T21）

/** 轮询等待条件成立（跑批时序：等 worker 真的动起来）。 */
async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('等待条件超时')
}

test('停止制作：工具边界中止、被停节回 pending、成果保留、继续不重跑已完成节', { skip }, async () => {
  const { teacherId, username, courseId } = await seedApprovedCourse('停止课')
  const teacher = { id: teacherId, username, role: 'producer' } as never
  mock.delayMs = 250
  try {
    const running = runWorkerOnce(workerId())
    await waitFor(
      async () => (await listSections(courseId)).some((s) => s.run_status === 'running'),
    )
    const stop = await stopProductionInternal(courseId)
    assert.equal(stop.stopped, true)
    assert.ok(stop.sectionId, '停止点落在具体某一节')
    assert.ok(stop.sectionTitle, '停止点带节标题')
    await running
  } finally {
    mock.delayMs = 0
  }

  const job = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
  assert.equal(job?.status, 'canceled', '停止后 job 记 canceled（不是失败）')

  // 被停节回到 pending（不是误导看板的 running 残留）；挂起原因不误落（停止不是失败）。
  const sections = await listSections(courseId)
  assert.ok(sections.every((s) => s.run_status !== 'running'), '无 running 残留')
  const stopped = sections.filter((s) => s.status === 'pending')
  assert.ok(stopped.length > 0, '有未完成节待继续')
  assert.ok(
    stopped.every((s) => s.run_status === 'pending' && s.run_last_error === null),
    '被停节回到干净的待产态',
  )

  const board = await getProductionBoard(teacher, courseId)
  assert.ok(board.stop, '看板回报停止点')
  assert.equal(board.stop?.stopped, true)
  assert.ok(board.stop?.sectionTitle, '看板停止点带节标题')

  // 完成节的 attempts 快照：继续时不得重跑它们。
  const doneAttempts = new Map(
    sections.filter((s) => s.status === 'complete').map((s) => [s.section_id, s.run_attempts]),
  )

  await resumeProductionInternal(courseId)
  const job2 = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
  assert.equal(job2?.status, 'queued', '继续制作重新入队')
  assert.notEqual(job2?.id, job?.id, '终态 job 不复活，新建一行')

  assert.equal(await runWorkerOnce(workerId()), true)
  await assertCourseDone(courseId)

  const after = await listSections(courseId)
  for (const [sectionId, attempts] of doneAttempts) {
    const row = after.find((s) => s.section_id === sectionId)
    assert.equal(row?.run_attempts, attempts, '继续不重跑已完成的节')
  }
})

test('停止与继续：排队中可停止（尚未开跑）、继续可再次入队、在跑时重复继续被挡', { skip }, async () => {
  const { courseId } = await seedApprovedCourse('停止二课')
  // 批准后 job 还在排队：停止 = 取消排队（还没开跑，无产物可保）。
  const stop = await stopProductionInternal(courseId)
  assert.equal(stop.stopped, true)
  assert.equal(stop.sectionId, null, '尚未开跑，停止点没有节')
  const stoppedJob = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
  assert.equal(stoppedJob?.status, 'canceled')

  await resumeProductionInternal(courseId)
  const job = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
  assert.equal(job?.status, 'queued')
  assert.notEqual(job?.id, stoppedJob?.id, '终态 job 不复活，新建一行')
  await assert.rejects(
    () => resumeProductionInternal(courseId),
    (err: unknown) =>
      err instanceof HttpError && err.status === 409 && err.code === 'production_already_running',
  )
  // 消费入队的 job，避免占住队列影响后续用例。
  assert.equal(await runWorkerOnce(workerId()), true)
  // 全部跑完后 job 终态：再停止被挡（没有在跑的制作任务可停）。
  await assert.rejects(
    () => stopProductionInternal(courseId),
    (err: unknown) =>
      err instanceof HttpError && err.status === 409 && err.code === 'production_not_running',
  )
})

test('继续制作：worker 还在工具边界收尾时继续——撤销停止请求，同一个 job 接着跑', { skip }, async () => {
  const { courseId } = await seedApprovedCourse('继续一课')
  mock.delayMs = 250
  try {
    const running = runWorkerOnce(workerId())
    await waitFor(
      async () => (await listSections(courseId)).some((s) => s.run_status === 'running'),
    )
    await stopProductionInternal(courseId)
    const mid = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
    assert.equal(mid?.status, 'running', '停止请求下达后 job 仍在跑')
    assert.equal(mid?.cancel_requested, true, '停止请求已挂在 job 上')

    await resumeProductionInternal(courseId)
    const after = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
    // 两种落点都算继续成功：同一个 job 撤销停止继续跑，或 worker 先一步停掉后新建一行。
    // 绝不接受「同一个 job 仍挂着 cancel_requested」——那等于点了继续什么都没发生。
    if (after?.id === mid?.id) {
      assert.equal(after.cancel_requested, false, '停止请求已撤销')
      assert.equal(after.status, 'running')
    } else {
      assert.equal(after?.status, 'queued', 'worker 先停掉时新建一行排队')
    }

    await running
  } finally {
    mock.delayMs = 0
  }
  await runWorkerOnce(workerId())
  await assertCourseDone(courseId)
})

test('进度入对话流：assistant 逐迭代留痕、制作清单流转、live 用后即清', { skip }, async () => {
  const { courseId } = await seedApprovedCourse('事件课')
  assert.equal(await runWorkerOnce(workerId()), true)

  const thread = await query<{ id: string }>(
    `SELECT id FROM agent_threads WHERE course_id = $1 AND phase = 'production' AND status = 'open'`,
    [courseId],
  )
  assert.ok(thread.length > 0, 'production 线程已建')
  const threadId = thread[0]!.id
  const rows = await query<{ role: string; payload: Record<string, unknown>; seq: string; ai_run_id: string | null }>(
    `SELECT role, payload, seq, ai_run_id FROM agent_messages WHERE thread_id = $1 ORDER BY seq ASC`,
    [threadId],
  )
  const events = rows.filter((row) => row.role === 'event')
  assert.ok(events.length > 0, '有进度事实')
  const seqs = events.map((row) => Number(row.seq))
  assert.deepEqual([...seqs].sort((a, b) => a - b), seqs, '事件按 seq 有序')

  // 九步事件词表已拆除：任何 step_* 事件都不再产生；model_call 聚合行也退场
  // （arch/08 §6：模型调用过程由 assistant 逐迭代消息承载，不再有 tokens 聚合行）。
  const stepKinds = events.filter((row) => String(row.payload.kind).startsWith('step_'))
  assert.deepEqual(stepKinds, [], 'step_* 事件不再写入')
  const modelCalls = events.filter((row) => row.payload.kind === 'model_call')
  assert.deepEqual(modelCalls, [], 'model_call 聚合行不再写入')

  // 本轮起点：production_started 带节级文案。
  const started = events.find((row) => row.payload.kind === 'production_started')
  assert.ok(started, '有本轮起点事件')
  assert.match(String(started?.payload.detail ?? ''), /每节一次/)

  // assistant 逐迭代留痕（arch/08 §6 主流形态）：并行节的气泡带节徽标（sectionTitle）、
  // 工具行、模型调用账目（ai_run_id）。两节都应有带节标识的消息。
  const assistantRows = rows.filter((row) => row.role === 'assistant')
  assert.ok(assistantRows.length > 0, 'assistant 消息已逐迭代落库')
  const withSection = assistantRows.filter(
    (row) => typeof row.payload.sectionTitle === 'string' && String(row.payload.sectionTitle).length > 0,
  )
  assert.ok(withSection.length > 0, 'assistant 消息带节标识（sectionTitle）')
  assert.ok(
    assistantRows.every((row) => Array.isArray(row.payload.tools)),
    'assistant 消息带工具行（可为空数组）',
  )
  const withTools = assistantRows.filter(
    (row) => Array.isArray(row.payload.tools) && (row.payload.tools as unknown[]).length > 0,
  )
  assert.ok(withTools.length > 0, '有带工具行的 assistant 消息')
  assert.ok(
    assistantRows.every((row) => typeof row.ai_run_id === 'string' && row.ai_run_id.length > 0),
    'assistant 消息挂模型调用账目',
  )

  // 制作清单（引擎托管，不经模型）：每节一份，收口时全部工序 done。
  const todoRows = rows.filter((row) => row.role === 'todo')
  assert.ok(todoRows.length > 0, 'todo 制作清单已落流')
  assert.ok(
    todoRows.every((row) => typeof row.payload.title === 'string' && /制作清单$/.test(String(row.payload.title))),
    '清单卡带节标题',
  )
  const latestTodo = todoRows[todoRows.length - 1]!
  const items = latestTodo.payload.items as { content: string; status: string }[]
  assert.equal(items.length, 7, '七道固定工序')
  assert.ok(items.every((item) => item.status === 'done'), '收口清单全部 done')

  // live 行用后即清：轮次结束后生产行（`${threadId}#production`）不存在。
  const liveRows = await query<{ thread_id: string }>(
    `SELECT thread_id FROM agent_live_turns WHERE thread_id = $1`,
    [`${threadId}#production`],
  )
  assert.equal(liveRows.length, 0, '生产行的 live 已清')

  // 本轮小结：production_completed 的 extra 带完成计数与挂起节（小结卡数据源）。
  const summary = events.find((row) => row.payload.kind === 'production_completed')
  assert.ok(summary, '有本轮收尾事件')
  assert.equal(summary?.payload.completed, 2, '两节全部完成')
  assert.equal(summary?.payload.total, 2)
  assert.deepEqual(summary?.payload.suspendedSectionIds, [])

  // 停止点推导：没有在跑的 job 时再停止被挡，看板无停止点。
  await assert.rejects(
    () => stopProductionInternal(courseId),
    (err: unknown) =>
      err instanceof HttpError && err.status === 409 && err.code === 'production_not_running',
  )
  const board = await getProductionBoardInternal(courseId)
  assert.equal(board.stop, null, '全部完成后无停止点')
})

test('停止动作写线程：production_stopped 事件落流、带节级停止点、看板回报', { skip }, async () => {
  const { teacherId, username, courseId } = await seedApprovedCourse('停止留痕课')
  const teacher = { id: teacherId, username, role: 'producer' } as never
  mock.delayMs = 250
  try {
    const running = runWorkerOnce(workerId())
    await waitFor(
      async () => (await listSections(courseId)).some((s) => s.run_status === 'running'),
    )
    const stop = await stopProductionInternal(courseId)
    assert.ok(stop.sectionId, '停止点带节')
    await running
  } finally {
    mock.delayMs = 0
  }

  // 停止请求落在工具边界：当前节的产物事件落在停止事件之后属正常（边界语义），
  // 所以断言「存在带节信息的停止事件」，不断言它是线程最后一条事件。
  const rows = await query<{ payload: Record<string, unknown> }>(
    `SELECT m.payload FROM agent_messages m
       JOIN agent_threads t ON t.id = m.thread_id
      WHERE t.course_id = $1 AND t.phase = 'production' AND m.role = 'event'
        AND m.payload->>'kind' = 'production_stopped'
      ORDER BY m.seq DESC LIMIT 1`,
    [courseId],
  )
  assert.ok(rows[0], '停止事件已落对话流')
  assert.ok(typeof rows[0]?.payload.sectionId === 'string', '停止事件带节 id')
  assert.ok(typeof rows[0]?.payload.sectionTitle === 'string', '停止事件带节标题')
  assert.equal(rows[0]?.payload.step, undefined, '步字段不复存在')

  const board = await getProductionBoard(teacher, courseId)
  assert.ok(board.stop, '看板从线程推导出停止点')
  assert.equal(board.stop?.stopped, true)
  assert.ok(board.stop?.sectionTitle, '停止点带节标题')

  await resumeProductionInternal(courseId)
  const board2 = await getProductionBoard(teacher, courseId)
  assert.equal(board2.stop, null, '继续后停止点过期')
  // 消费续跑 job，避免占住队列。
  assert.equal(await runWorkerOnce(workerId()), true)
})

test('看板带目录树：大纲页签按篇/章/课时呈现层级（sections 只有叶子）', { skip }, async () => {
  const { teacherId, courseId } = await seedApprovedCourse('目录树课')
  const board = await getProductionBoardInternal(courseId)

  // sections 只有叶子节（标题带章内课时号前缀），outline 带全树。
  assert.equal(board.sections.length, 2)
  assert.equal(board.outline.length, 4)
  const part = board.outline.find((node) => node.level === 1)
  const chapter = board.outline.find((node) => node.level === 2)
  assert.equal(part?.title, '第一篇 总论')
  assert.equal(chapter?.parentId, part?.id)
  // 节号 = 目录叶子节点 id：树上的课时行与节行一一对应。
  for (const section of board.sections) {
    assert.ok(board.outline.some((node) => node.id === section.sectionId))
  }

  // 没有目录树的课（无目标无目录）：outline 空数组，前端回退平铺。
  const bare = await createCourse(teacherId, '无目录课')
  const bareBoard = await getProductionBoardInternal(bare.id)
  assert.deepEqual(bareBoard.outline, [])
})
