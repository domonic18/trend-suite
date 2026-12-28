import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { REMOVE_ALL_MESSAGES } from '@langchain/langgraph'
import type { BaseMessage } from '@langchain/core/messages'
import {
  AGENT_BOUND_ACTION,
  AGENT_EVENT_KIND,
  AGENT_NOTE_KIND,
  SECTION_TOOL_FATAL_SUMMARY,
  SECTION_TOOL_REJECTED_SUMMARY,
} from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { getCheckpointer, sectionCheckpointerKey } from '@/server/agent-runtime/checkpoint'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { approvePlan } from '@/server/content/plans/service'
import { buildSkeleton, parseOutline } from '@/server/content/plans/outline'
import { glossaryOf, validateConceptMap } from '@/server/content/plans/concepts'
import * as plansRepo from '@/server/content/plans/repo'
import { runWorkerOnce, workerId } from '@/server/pipeline/jobs/worker'
import { workerHandlers } from '@/server/worker-handlers'
import { findJobByCourse } from '@/server/pipeline/jobs/repo'
import { createModelEntry, updateTaskBinding } from '@/server/models/service'
import { HttpError } from '@/server/lib/http'
import {
  getProductionWorkspace,
  getProductionWorkspaceInternal,
  resumeProductionInternal,
  retryProductionSectionInternal,
  stopProductionInternal,
} from './service'
import { listSections, qualityResultOf } from './repo'
import { planItemIdOf } from './plan-board'
import { MAX_TOOL_REJECTS, SECTION_LLM_MAX_TOKENS } from './limits'
import { startMockLlm, mockUnitIdFor, type MockLlm } from './mock-llm'
import { startMockQuotes, type MockQuotes } from '@/server/content/quotes/mock-quotes'
import { stopAgentRun } from '@/server/agent-chat/service'
import { JOB_KIND } from '@/server/pipeline/jobs/kinds'

/**
 * 节级生产验收（arch/05 §6 + arch/08 v9）：
 * ① 批准后自动起跑（只播种 sections 行 + job 入队；一节一次 Agent 自主完成全部产物）
 * ② 工具拒绝自纠：坏产物 REJECTED 回对话，模型同对话修正，不烧外层重试
 * ③ 三连拒挂起：进度保留、原因可见、他节不受影响、重试可恢复
 * ④ 两课并行互不阻塞；终态无部分产物（对外只认 sections.status=complete）
 * 另补：可重试错误按节自动重试（attempts 上限后挂起）、统一输出预算、
 * production_tasks 停写（九步状态机已拆除）、重试的业务门禁。
 * 过程可见（v9 主流形态）：制作开始处由引擎写入课程级总执行计划（run_id=null，
 * 每节一条、随节起止与挂起/重试确定性翻态）；节轮 run_started→活动行→run_ended，
 * 节内零 todo_write，节完成不问审阅（零审阅卡）。
 * 停止/继续（工具边界中止）在本文件后半。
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

const OUTLINE_TEXT = ['第一章 什么是趋势', '1. 趋势的定义', '2. 级别的概念'].join('\n')

async function seedApprovedCourse(
  name: string,
  outlineText: string = OUTLINE_TEXT,
): Promise<{
  teacher: Awaited<ReturnType<typeof createAccount>>
  teacherId: string
  username: string
  courseId: string
  sectionIds: string[]
}> {
  const username = `laoshi-${randomBytes(4).toString('hex')}`
  const teacher = await createAccount({ username, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(teacher.id, name)

  const outline = parseOutline(outlineText)
  // 工作区大纲树的树源是 courses.outline / outline_text（真实链路里由提交目标与
  // 目录写入）；直插 plan 的验收助手也要写上这一步，树源才是完整的。
  await plansRepo.updateCoursePlanInput(course.id, {
    goal: '学会看盘',
    outlineText,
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
  return {
    teacher,
    teacherId: teacher.id,
    username,
    courseId: course.id,
    sectionIds: sections.map((s) => s.section_id),
  }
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

type EventRow = {
  kind: string
  payload: Record<string, unknown>
  seq: string
  run_id: string | null
  ai_run_id: string | null
}

/** 课程 production 线程里的指定 noteKind 留痕行（按 seq 升序）。 */
async function productionNotes(courseId: string, noteKind: string): Promise<{ payload: Record<string, unknown> }[]> {
  return query<{ payload: Record<string, unknown> }>(
    `SELECT e.payload FROM agent_events e
       JOIN agent_threads t ON t.id = e.thread_id
      WHERE t.course_id = $1 AND t.phase = 'production' AND e.kind = 'note'
        AND e.payload->>'noteKind' = $2
      ORDER BY e.seq ASC`,
    [courseId, noteKind],
  )
}

async function openProductionThread(courseId: string): Promise<string> {
  const thread = await query<{ id: string }>(
    `SELECT id FROM agent_threads WHERE course_id = $1 AND phase = 'production' AND status = 'open'`,
    [courseId],
  )
  assert.ok(thread.length > 0, 'production 线程已建')
  return thread[0]!.id
}

test('验收① 批准即起跑：只播种 sections 行，一次 Agent 运行产全物，九步任务行不再写', { skip }, async () => {
  const { courseId } = await seedApprovedCourse('验收一课')

  const sections = await listSections(courseId)
  assert.equal(sections.length, 2)
  assert.ok(sections.every((s) => s.status === 'pending' && s.run_status === 'pending'), '播种全 pending')
  assert.equal(await productionTaskCount(courseId), 0, '九步逐步行停写：不再预插任务')
  const job = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
  assert.equal(job?.status, 'queued')

  // 上下文投影（arch/05 §6）：请求级压缩只改本次下发，checkpoint 全量保留、绝无 RemoveMessage；
  // 每次模型调用打一条 [context] 指标日志。
  const contextLogs: string[] = []
  const originalLog = console.log
  console.log = (...args: unknown[]) => {
    contextLogs.push(args.map((arg) => String(arg)).join(' '))
  }
  let claimed = false
  try {
    claimed = await runWorkerOnce(workerHandlers, workerId())
  } finally {
    console.log = originalLog
  }
  assert.equal(claimed, true)
  await assertCourseDone(courseId)
  const contextLines = contextLogs.filter((line) => line.startsWith('[context] lane=section id='))
  assert.ok(contextLines.length >= 16, '每次模型调用打一条 [context] 指标日志')
  assert.ok(
    contextLines.every((line) => /\best=\d+ budget=\d+ dropped=\d+/.test(line)),
    '日志带 est/budget/dropped',
  )
  const saver = await getCheckpointer()
  for (const section of sections) {
    const tuple = await saver.getTuple({
      configurable: { thread_id: sectionCheckpointerKey(courseId, section.section_id) },
    })
    const messages = (tuple?.checkpoint?.channel_values?.messages ?? []) as BaseMessage[]
    assert.ok(messages.length >= 8, 'checkpoint 保留完整对话（压缩不写回）')
    assert.ok(messages.some((message) => message.getType() === 'human'), 'kickoff 仍在 checkpoint')
    assert.ok(messages.some((message) => message.getType() === 'tool'), '工具回执仍在 checkpoint')
    assert.ok(
      !messages.some((message) => (message as { id?: unknown }).id === REMOVE_ALL_MESSAGES),
      '绝不写 RemoveMessage',
    )
  }

  // 工作区视图（admin 可读）：节状态、产物计数、总体百分比——右栏看板的数据源。
  const workspace = await getProductionWorkspace(
    { id: 'x', username: 'x', role: 'admin' } as never,
    courseId,
  )
  assert.ok(workspace.sections.every((s) => s.status === 'complete'))
  assert.equal(workspace.completed, 2)
  assert.equal(workspace.total, 2)
  assert.equal(workspace.pct, 100, '全部完成时百分比 100')
  for (const section of workspace.sections) {
    assert.ok(section.counts.caseStocks >= 2, '案例股 ≥2')
    assert.ok(section.counts.figures >= 1, '图示 ≥1')
    assert.ok(section.counts.widgets >= 1, '其余课件 ≥1')
    assert.ok(section.counts.replayWidgets >= 1, '回放课件 ≥1')
    assert.ok(section.counts.bodyChars > 0, '正文已落库')
    assert.equal(section.reviewVerdict, 'pass', '评审放行落 placeholder')
    // 教学设计先于制作：节 Agent 动笔前写的设计落库并暴露给右栏。
    assert.ok(section.design, '教学设计已落库')
    assert.ok(section.design!.objectives.length >= 2, '设计带教学目标')
    assert.ok(section.design!.flow.length >= 3, '设计带讲授顺序')
    assert.ok(section.design!.figures.length >= 1, '设计带图示计划')
  }
  // 节级模型调用有账本（一节一轮 ≥8 次调用，两节 ≥16）。
  const runCounts = await query<{ count: string }>(
    `SELECT COUNT(*)::int AS count FROM ai_runs WHERE ref_type = 'production_section'`,
  )
  assert.ok(Number(runCounts[0]?.count ?? 0) >= 16, '节级 Agent 调用有账本')
})

test('输出预算统一按节下发：出站 max_tokens 是节级预算，不是通道默认', { skip }, async () => {
  const { courseId } = await seedApprovedCourse('预算一课')
  const before = mock.calls.length
  assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
  await assertCourseDone(courseId)

  // 只看节 Agent 的出站调用（带工具）：submit_review 里的质量复核员是独立的 runLlmText
  // 槽位，自带 2000 的评审预算，不在「节级预算统一」的口径里。
  const bodies = mock.calls
    .slice(before)
    .map((call) => call.body as { max_tokens?: unknown; tools?: unknown })
    .filter((body) => typeof body.max_tokens === 'number' && Array.isArray(body.tools))
  assert.ok(bodies.length > 0, '节级 Agent 有出站调用')
  assert.ok(
    bodies.every((body) => body.max_tokens === SECTION_LLM_MAX_TOKENS),
    `出站 max_tokens 统一 ${SECTION_LLM_MAX_TOKENS}（32K 上限，不再按步差异化）`,
  )
})

test('验收② 工具拒绝自纠：坏产物 REJECTED 回对话，同对话修正后落库，不烧节级重试', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('自纠一课')
  const sectionId = sectionIds[0] ?? ''
  // 601318 不在本节案例股清单内：第一版正文被复检拒绝（stock_not_in_list），第二版换好产物。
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
        ':::sidenote title=趋势',
        '价格运行的方向，由高低点序列刻画。',
        ':::',
        '',
        '实例：[[stock:601318|中国平安]] 2023 年周线重心逐级上移，回调不破前低，是教科书式的多头趋势样本，讲解见 [[unit:__MOCK_UNIT__|原片对照]]。',
        '',
        '检查清单：周期是否一致；高低点是否依次抬升；量能是否配合；级别之间是否互相印证，四个问题逐一过。',
        '',
        '常见误用：把日内波动当趋势反转，或在两个级别信号冲突时强行入场——级别混看是初学者最常踩的坑，务必先定级别再看方向。',
      ].join('\n'),
    },
  }
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
    await assertCourseDone(courseId)

    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.run_attempts, 1, '拒绝在对话内消化：一次运行完成，不烧外层重试')
    assert.equal(section?.body_status, 'draft', '修正后的正文落库')
    const body = await query<{ body: string | null }>(
      `SELECT body FROM sections WHERE course_id = $1 AND section_id = $2`,
      [courseId, sectionId],
    )
    assert.ok(!String(body[0]?.body ?? '').includes('601318'), '落库的是修正后的正文，不是被拒稿')
    // 对话流不出现节级失败事实（拒绝发生在工具结果里，不是 outer retry）。
    const failedNotes = await productionNotes(courseId, AGENT_NOTE_KIND.sectionFailed)
    const suspendedNotes = await productionNotes(courseId, AGENT_NOTE_KIND.sectionSuspended)
    assert.equal(failedNotes.length + suspendedNotes.length, 0, '自纠成功不产生失败事件')
  } finally {
    mock.rejectFor = null
  }
})

test('软评审不计熔断：评审 needs_work 以 REVIEW 回对话，模型修正后重提 → 一次运行完成、不挂起', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('软评审课', '第一章 什么是趋势\n1. 趋势的定义')
  const sectionId = sectionIds[0] ?? ''
  mock.needsWorkFor = sectionId
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
    await assertCourseDone(courseId)
    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.run_attempts, 1, '软评审在对话内消化：一次运行完成，不烧外层重试')
    assert.equal(section?.run_last_error, null, '不留失败原因')

    // 对话流：收尾自检两行都是 ok（软评审不是失败），第一行摘要给人话意见。
    const threadId = await openProductionThread(courseId)
    const runStart = await query<{ run_id: string }>(
      `SELECT run_id FROM agent_events
        WHERE thread_id = $1 AND kind = $2 AND payload->>'sectionId' = $3`,
      [threadId, AGENT_EVENT_KIND.runStarted, sectionId],
    )
    const calls = await query<EventRow>(
      `SELECT kind, payload, seq, run_id, ai_run_id FROM agent_events
        WHERE thread_id = $1 AND run_id = $2 AND kind = $3 AND payload->>'name' = 'submit_review'
        ORDER BY seq ASC`,
      [threadId, runStart[0]!.run_id, AGENT_EVENT_KIND.toolCall],
    )
    assert.equal(calls.length, 2, '一次 REVIEW + 一次放行')
    assert.ok(calls.every((row) => row.payload.ok === true), '软评审行不是失败行')
    assert.match(String(calls[0]?.payload.resultSummary ?? ''), /需返工/, '教师看到人话意见')
    assert.doesNotMatch(String(calls[0]?.payload.resultSummary ?? ''), /needs_work|submit_review/, '内部码不进教师可见面')

    const failedNotes = await productionNotes(courseId, AGENT_NOTE_KIND.sectionFailed)
    const suspendedNotes = await productionNotes(courseId, AGENT_NOTE_KIND.sectionSuspended)
    assert.equal(failedNotes.length + suspendedNotes.length, 0, '软评审不产生失败 / 挂起事件')
  } finally {
    mock.needsWorkFor = null
  }
})

/** 复核员不达标输出：正文教材感 2 分（单维 < 3 不放行），带一条定位到行号的问题。 */
const QUALITY_FAIL = JSON.stringify({
  scores: { prose: 2, teaching: 3, figures: 4, interactives: 3, grounding: 4, presentation: 3 },
  issues: [{ dimension: 'prose', location: 'L3', problem: '口语碎片', suggestion: '改成完整陈述句' }],
})

/** 本节评审工具行（对话流 tool_call 事件，按 seq 升序）。 */
async function reviewCalls(threadId: string, sectionId: string): Promise<EventRow[]> {
  const runStart = await query<{ run_id: string }>(
    `SELECT run_id FROM agent_events
      WHERE thread_id = $1 AND kind = $2 AND payload->>'sectionId' = $3`,
    [threadId, AGENT_EVENT_KIND.runStarted, sectionId],
  )
  return query<EventRow>(
    `SELECT kind, payload, seq, run_id, ai_run_id FROM agent_events
      WHERE thread_id = $1 AND run_id = $2 AND kind = $3 AND payload->>'name' = 'submit_review'
      ORDER BY seq ASC`,
    [threadId, runStart[0]!.run_id, AGENT_EVENT_KIND.toolCall],
  )
}

/** 不含 :::figure 的正文（过校验）：三张已落库图示全部成为孤儿（孤儿图软评审注入）。 */
const FIGURELESS_DRAFT = [
  '# 1. 趋势的定义',
  '',
  '趋势是价格运行的方向：高点与低点依次抬升为多头，依次下移为空头。这是本节最核心的概念，讲师在原片 [[unit:__MOCK_UNIT__|原片演示]] 中逐笔画出了这条主线。',
  '',
  '判断依据：先定级别再看方向。周线上只看大波段，日线上才谈入场时机；两个级别打架时，听大级别的。',
  '',
  '实例：[[stock:600519|贵州茅台]] 2023 年周线重心逐级上移，回调不破前低，是教科书式的多头趋势样本。',
  '',
  '检查清单：周期是否一致；高低点是否依次抬升；量能是否配合；级别之间是否互相印证，四个问题逐一过。',
  '',
  '常见误用：把日内波动当趋势反转，或在两个级别信号冲突时强行入场——级别混看是初学者最常踩的坑，务必先定级别再看方向。',
].join('\n')

test('孤儿图软评审：正文没引用落库图示 → REVIEW 提醒一次 → 重提放行，不计熔断、不删图、不挂节', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('孤儿图课', '第一章 什么是趋势\n1. 趋势的定义')
  const sectionId = sectionIds[0] ?? ''
  mock.overrides = [{ courseId, tool: 'write_section_draft', product: { markdown: FIGURELESS_DRAFT } }]
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
    await assertCourseDone(courseId)
    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.run_attempts, 1, '软评审在对话内消化：一次运行完成，不烧外层重试')
    assert.equal(section?.run_last_error, null, '不留失败原因')

    const calls = await reviewCalls(await openProductionThread(courseId), sectionId)
    assert.equal(calls.length, 2, '只提醒一次：一次孤儿图 REVIEW + 一次放行')
    assert.ok(calls.every((row) => row.payload.ok === true), '孤儿图提醒不是失败行')
    const firstSummary = String(calls[0]?.payload.resultSummary ?? '')
    assert.match(firstSummary, /没被正文引用/, '教师看到人话意见')
    assert.doesNotMatch(firstSummary, /drop_figures|list_figures/, '工具名不进教师可见面')

    // 提醒不代删：评审时提醒几张，完成时就还是几张（删或补引用由模型 / 教师决定），绝不因孤儿图挂节。
    const figures = await query<{ count: string }>(
      `SELECT COUNT(*)::int AS count FROM figures WHERE course_id = $1 AND section_id = $2`,
      [courseId, sectionId],
    )
    const mentioned = Number(firstSummary.match(/^(\d+) 张图示/)?.[1])
    assert.ok(mentioned >= 1, '提醒行带孤儿图张数')
    assert.equal(Number(figures[0]?.count), mentioned, '图示未被代删，原样保留')
    const failedNotes = await productionNotes(courseId, AGENT_NOTE_KIND.sectionFailed)
    const suspendedNotes = await productionNotes(courseId, AGENT_NOTE_KIND.sectionSuspended)
    assert.equal(failedNotes.length + suspendedNotes.length, 0, '孤儿图提醒不产生失败 / 挂起事件')
  } finally {
    mock.overrides = []
  }
})

test('质量门禁：首评不达标 REVIEW 返工 → 复评达标放行——一次运行完成、reviseRounds=1、不计熔断', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('质量返工课', '第一章 什么是趋势\n1. 趋势的定义')
  const sectionId = sectionIds[0] ?? ''
  mock.qualityReplies = [QUALITY_FAIL]
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
    await assertCourseDone(courseId)
    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.run_attempts, 1, '返工在对话内消化：一次运行完成，不烧外层重试')
    assert.equal(section?.run_last_error, null)
    const quality = qualityResultOf(section!)
    assert.equal(quality?.passed, true, '复评达标放行')
    assert.equal(quality?.flagged, false)
    assert.equal(quality?.reviseRounds, 1, '记已返工一轮')

    const calls = await reviewCalls(await openProductionThread(courseId), sectionId)
    assert.equal(calls.length, 2, '一次 REVIEW 返工 + 一次放行')
    assert.ok(calls.every((row) => row.payload.ok === true), '质量返工行不是失败行')
    assert.match(String(calls[0]?.payload.resultSummary ?? ''), /质量复核未达标/)
    assert.doesNotMatch(String(calls[0]?.payload.resultSummary ?? ''), /submit_review|prose/, '内部码不进教师可见面')

    const failedNotes = await productionNotes(courseId, AGENT_NOTE_KIND.sectionFailed)
    const suspendedNotes = await productionNotes(courseId, AGENT_NOTE_KIND.sectionSuspended)
    const flaggedNotes = await productionNotes(courseId, AGENT_NOTE_KIND.sectionQualityFlagged)
    assert.equal(failedNotes.length + suspendedNotes.length + flaggedNotes.length, 0, '返工后达标：无失败 / 挂起 / 标记')
  } finally {
    mock.qualityReplies = []
  }
})

test('质量门禁：返工后仍不达标 → 放行并标记「质量待改」——节 complete、留痕、run_ended 摘要可见', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('质量标记课', '第一章 什么是趋势\n1. 趋势的定义')
  const sectionId = sectionIds[0] ?? ''
  mock.qualityReplies = [QUALITY_FAIL, QUALITY_FAIL]
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
    await assertCourseDone(courseId)
    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.run_attempts, 1, '标记不是失败：不烧外层重试')
    assert.equal(section?.run_last_error, null)
    const quality = qualityResultOf(section!)
    assert.equal(quality?.flagged, true)
    assert.equal(quality?.passed, false)
    assert.equal(quality?.reviseRounds, 1)
    assert.equal(quality?.issues[0]?.location, 'L3')

    const threadId = await openProductionThread(courseId)
    const calls = await reviewCalls(threadId, sectionId)
    assert.equal(calls.length, 2, '两轮复核都在对话内：REVIEW 返工 + 放行标记')
    assert.ok(calls.every((row) => row.payload.ok === true), '放行标记不是失败行')
    assert.match(String(calls[1]?.payload.resultSummary ?? ''), /质量待改/)

    const flaggedNotes = await productionNotes(courseId, AGENT_NOTE_KIND.sectionQualityFlagged)
    assert.equal(flaggedNotes.length, 1, '标记留痕一条')
    assert.equal(flaggedNotes[0]?.payload.sectionId, sectionId)
    assert.equal(flaggedNotes[0]?.payload.level, 'info', '标记是提示不是错误')
    const ended = await query<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM agent_events
        WHERE thread_id = $1 AND kind = $2 AND payload->>'outcome' = 'completed'
        ORDER BY seq DESC LIMIT 1`,
      [threadId, AGENT_EVENT_KIND.runEnded],
    )
    assert.match(String(ended[0]?.payload.summary ?? ''), /质量待改/, 'run_ended 摘要让人看见')
  } finally {
    mock.qualityReplies = []
  }
})

test('质量门禁：复核员出错 → 跳过复核照常完成，error 留痕、不标记不挂起', { skip }, async () => {
  const { courseId } = await seedApprovedCourse('质量复核员出错课', '第一章 什么是趋势\n1. 趋势的定义')
  mock.qualityReplies = ['不是 JSON', '{"scores":']
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
    await assertCourseDone(courseId)
    const section = (await listSections(courseId))[0]!
    assert.equal(section.run_attempts, 1)
    assert.equal(section.quality?.result, null)
    assert.match(String(section.quality?.error), /两次都无法解析/)
    const flaggedNotes = await productionNotes(courseId, AGENT_NOTE_KIND.sectionQualityFlagged)
    const suspendedNotes = await productionNotes(courseId, AGENT_NOTE_KIND.sectionSuspended)
    assert.equal(flaggedNotes.length + suspendedNotes.length, 0)
  } finally {
    mock.qualityReplies = []
  }
})

test('互动实验：创意产出两坏 → 工具 REJECTED 回对话自纠 → 落库；创意调用记自己的账不被迭代冒领', { skip }, async () => {
  // 单节课程：创意产出队列是全局 FIFO，并行节会互相消费，单节才能钉死调用次序。
  const { courseId, sectionIds } = await seedApprovedCourse('互动实验课', '第一章 什么是趋势\n1. 趋势的定义')
  const sectionId = sectionIds[0] ?? ''
  assert.equal(sectionIds.length, 1, '单节课程')
  // 创意槽位前两次产出带 fetch( 的 HTML：工具内带反馈重试一次仍不过 → 工具 REJECTED（计熔断 1 次）；
  // 节 Agent 同对话再调一次工具，产出队列已耗尽 → 默认好 HTML 落库。
  const bad = `<style>.lab{color:var(--p-ink)}</style><div class="lab">实验</div><script>fetch("https://example.invalid")</script>`
  mock.artifactReplies = [bad, bad]
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
    await assertCourseDone(courseId)
    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.run_attempts, 1, '拒绝在对话内消化，不烧外层重试')

    const widgets = await query<{ code: string | null }>(
      `SELECT code FROM widget_specs WHERE course_id = $1 AND section_id = $2 AND type = 'interactive-artifact'`,
      [courseId, sectionId],
    )
    assert.deepEqual(
      widgets.map((row) => row.code),
      ['position-lab'],
      '落库的是修正后的实验（key 存 code 列）',
    )

    const threadId = await openProductionThread(courseId)
    const runStart = await query<{ run_id: string }>(
      `SELECT run_id FROM agent_events
        WHERE thread_id = $1 AND kind = $2 AND payload->>'sectionId' = $3`,
      [threadId, AGENT_EVENT_KIND.runStarted, sectionId],
    )
    const calls = await query<EventRow>(
      `SELECT kind, payload, seq, run_id, ai_run_id FROM agent_events
        WHERE thread_id = $1 AND run_id = $2 AND kind = $3 AND payload->>'name' = 'write_interactive_artifact'
        ORDER BY seq ASC`,
      [threadId, runStart[0]!.run_id, AGENT_EVENT_KIND.toolCall],
    )
    assert.equal(calls.length, 2, '一次 REJECTED + 一次成功')
    assert.equal(calls[0]?.payload.ok, false)
    assert.equal(calls[0]?.payload.resultSummary, SECTION_TOOL_REJECTED_SUMMARY, '教师只看短语，安检命中项不进对话流')
    assert.equal(calls[1]?.payload.ok, true)
    // 精确原因（含安检命中项）只留在 agent_tool_traces：给模型的自纠反馈与排障都从这里来。
    const traces = await query<{ result: string; ok: boolean }>(
      `SELECT result, ok FROM agent_tool_traces
        WHERE thread_id = $1 AND run_id = $2 AND tool_name = 'write_interactive_artifact'
        ORDER BY created_at ASC`,
      [threadId, runStart[0]!.run_id],
    )
    assert.equal(traces.length, 2)
    assert.equal(traces[0]?.ok, false)
    assert.match(traces[0]?.result ?? '', /fetch\(\)/, '拒绝原文留在追踪里')

    // 创意调用记自己的 task_key（content.courseware_creative），不挂到节迭代的任何事件上。
    const creative = await query<{ id: string; status: string; summary: string }>(
      `SELECT id, status, summary FROM ai_runs
        WHERE ref_type = 'production_section' AND ref_id = $1 AND task_key = 'content.courseware_creative'`,
      [section!.id],
    )
    assert.ok(creative.length >= 3, '两次坏 + 一次好，逐次调用都有账本')
    assert.ok(creative.every((row) => row.status === 'succeeded'), '坏 HTML 也是成功调用（模型侧没错，是产出不过安检）')
    assert.ok(creative.every((row) => row.summary.startsWith('artifact: ')), 'summary 带 artifact 阶段前缀')
    const claimed = await query<{ id: string }>(`SELECT id FROM agent_events WHERE ai_run_id = ANY($1::text[])`, [
      creative.map((row) => row.id),
    ])
    assert.deepEqual(claimed, [], '创意调用不被节迭代挂账冒领')
  } finally {
    mock.artifactReplies = []
  }
})

test('互动实验降级不再静默：创意模型不可用 → 节照常完成不挂起，收口摘要注明原因', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('创意不可用课', '第一章 什么是趋势\n1. 趋势的定义')
  const sectionId = sectionIds[0] ?? ''
  mock.artifactStatus = 500
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
    await assertCourseDone(courseId)
    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.run_attempts, 1, '降级不烧外层重试')

    const widgets = await query<{ code: string | null }>(
      `SELECT code FROM widget_specs WHERE course_id = $1 AND section_id = $2 AND type = 'interactive-artifact'`,
      [courseId, sectionId],
    )
    assert.deepEqual(widgets, [], '互动实验未落库')

    const threadId = await openProductionThread(courseId)
    const ended = await query<{ payload: { outcome?: string; summary?: string } }>(
      `SELECT payload FROM agent_events WHERE thread_id = $1 AND kind = $2 ORDER BY seq DESC LIMIT 1`,
      [threadId, AGENT_EVENT_KIND.runEnded],
    )
    assert.equal(ended[0]?.payload.outcome, 'completed')
    assert.match(String(ended[0]?.payload.summary ?? ''), /互动实验未生成：创意模型上游异常/, '收口摘要让人看见降级原因')
  } finally {
    mock.artifactStatus = null
  }
})

test('验收③ 三连拒挂起：原因可见、他节不受影响；重试后追平', { skip }, async () => {
  const { teacherId, username, courseId, sectionIds } = await seedApprovedCourse('验收三课')
  const suspendedId = sectionIds[0] ?? ''
  // 案例股产物连续三次过不了复检（窗口起止颠倒）→ 熔断挂起（硬校验失败才计熔断）。
  mock.rejectFor = { sectionId: suspendedId, tool: 'write_case_stocks', times: MAX_TOOL_REJECTS }
  const teacher = { id: teacherId, username, role: 'producer' } as never
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
    const workspace = await getProductionWorkspace(teacher, courseId)
    const suspended = workspace.sections.find((s) => s.sectionId === suspendedId)
    const other = workspace.sections.find((s) => s.sectionId === sectionIds[1])
    assert.ok(suspended && other)
    assert.equal(suspended.status, 'pending', '挂起节对外仍是 pending（绝不部分落库）')
    assert.equal(suspended.runStatus, 'suspended', '挂起态在工作区可见')
    assert.match(suspended.runLastError ?? '', /连续 3 次复检拒绝/, '三连拒原因可见')
    assert.match(suspended.runLastError ?? '', /write_case_stocks/, '原因指名工具')
    assert.equal(other.status, 'complete', '他节不受影响')
    assert.equal(workspace.completed, 1)
    assert.equal(workspace.pct, 50, '完成一半时百分比 50')

    // 挂起事实入对话流，带 sectionId/sectionTitle（前端挂每节重试入口的依据）。
    const events = (await productionNotes(courseId, AGENT_NOTE_KIND.sectionSuspended)).filter(
      (row) => row.payload.sectionId === suspendedId,
    )
    assert.ok(events.length >= 1, 'section_suspended 事件落流')
    assert.equal(events[0]?.payload.sectionTitle, suspended.title)
    assert.equal(events[0]?.payload.retryable, true, '挂起节可就地重试')
    // 教师口径（arch/08 §6）：事件是人话——工序名与「已完成的部分已保留」在场，
    // 内部码与工具名不在场（精确原因只进 last_error 供重试提示词自纠）。
    const detail = String(events[0]?.payload.text ?? '')
    assert.match(detail, /挂起待人工/, '挂起事实开门见山')
    assert.match(detail, /选定案例股/, '失败工序用人话')
    assert.match(detail, /已完成的部分已保留/, '挂起事件带成果保留说明')
    assert.doesNotMatch(detail, /[a-z]{2,}_[a-z]{2,}/, '事件不带内部码或工具名')

    // 本轮小结：总账一句话（节级事实各有 section_suspended 留痕，不重复携带）。
    const summary = await productionNotes(courseId, AGENT_NOTE_KIND.productionCompleted)
    assert.ok(summary[0], '有本轮收尾事件')
    assert.match(String(summary[0]?.payload.text ?? ''), /1\/2 节完成/)
    assert.match(String(summary[0]?.payload.text ?? ''), /1 节挂起待人工/)

    // 课程级总计划：挂起节落 suspended，已完成节落 done。
    const threadId = await openProductionThread(courseId)
    const round1Plan = await query<EventRow>(
      `SELECT kind, payload, seq, run_id, ai_run_id FROM agent_events
        WHERE thread_id = $1 AND run_id IS NULL AND kind IN ('plan', 'plan_item')
        ORDER BY seq ASC`,
      [threadId],
    )
    assert.equal(round1Plan.filter((r) => r.kind === AGENT_EVENT_KIND.plan).length, 1, '首轮恰一条总计划')
    const latest1 = new Map<string, string>()
    for (const row of round1Plan.filter((r) => r.kind === AGENT_EVENT_KIND.planItem)) {
      latest1.set(String(row.payload.itemId), String(row.payload.state))
    }
    assert.equal(latest1.get(planItemIdOf(suspendedId)), 'suspended', '总计划挂起节标 suspended')
    assert.equal(latest1.get(planItemIdOf(sectionIds[1] ?? '')), 'done', '总计划完成节标 done')
  } finally {
    mock.rejectFor = null
  }

  await retryProductionSectionInternal(courseId, suspendedId)
  const retried = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === suspendedId))
  assert.equal(retried?.run_status, 'pending', '重试把挂起节放回待产')
  assert.equal(retried?.run_attempts, 0, '重试清零尝试计数')
  assert.equal(retried?.run_last_error, null, '重试清空失败原因')
  assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
  await assertCourseDone(courseId)

  // 重试新轮写入第 2 条总计划（前端原位替换），立即补齐已完成节 done，重试节 active→done。
  const threadId2 = await openProductionThread(courseId)
  const allPlan = await query<EventRow>(
    `SELECT kind, payload, seq, run_id, ai_run_id FROM agent_events
      WHERE thread_id = $1 AND run_id IS NULL AND kind IN ('plan', 'plan_item')
      ORDER BY seq ASC`,
    [threadId2],
  )
  const plans = allPlan.filter((r) => r.kind === AGENT_EVENT_KIND.plan)
  assert.equal(plans.length, 2, '重试新一轮写入第 2 条课程级总计划')
  const round2Seq = Number(plans[1]!.seq)
  const round2Items = allPlan.filter((r) => r.kind === AGENT_EVENT_KIND.planItem && Number(r.seq) > round2Seq)
  assert.ok(
    round2Items.some((r) => r.payload.itemId === planItemIdOf(sectionIds[1] ?? '') && r.payload.state === 'done'),
    '新轮总计划补齐已完成节为 done',
  )
  const retriedStates = round2Items
    .filter((r) => r.payload.itemId === planItemIdOf(suspendedId))
    .map((r) => String(r.payload.state))
  assert.deepEqual(retriedStates, ['active', 'done'], '重试节在总计划中 active → done')
})

test('形状不过同样走复检口径：同产物三连拒即挂起，工具行落 err 归短语、字段级诊断留在追踪', { skip }, async () => {
  // 不可归一化的非数组对象仍走字段级诊断与三连拒熔断，绝不空转到墙钟。
  const { courseId, sectionIds } = await seedApprovedCourse('形状课')
  const sectionId = sectionIds[0] ?? ''
  mock.rejectFor = {
    sectionId,
    tool: 'write_figure_spec',
    times: MAX_TOOL_REJECTS,
    product: { figures: { wrong: [{ kind: 'generated', caption: '扉页装饰', prompt: 'p' }] } },
  }
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.run_status, 'suspended', '形状三连拒挂起，不空转到墙钟')
    assert.match(section?.run_last_error ?? '', /write_figure_spec 连续 3 次复检拒绝：参数格式错误：figures：应为 JSON 数组/)
    assert.ok(!String(section?.run_last_error ?? '').includes('扉页装饰'), '诊断只给字段级定位，不回显入参正文')

    // 对话流工具行（并行节共线程：按本节轮次 run_id 过滤）：三次都落 err 并归短语——
    // 既不是「进行中」也不是成功；教师可见面不带校验原文。
    const threadId = await openProductionThread(courseId)
    const runStart = await query<{ run_id: string }>(
      `SELECT run_id FROM agent_events
        WHERE thread_id = $1 AND kind = $2 AND payload->>'sectionId' = $3`,
      [threadId, AGENT_EVENT_KIND.runStarted, sectionId],
    )
    assert.ok(runStart[0]?.run_id, '节轮有 run_id')
    const calls = await query<EventRow>(
      `SELECT kind, payload, seq, run_id, ai_run_id FROM agent_events
        WHERE thread_id = $1 AND run_id = $2 AND kind = $3 AND payload->>'name' = 'write_figure_spec'
        ORDER BY seq ASC`,
      [threadId, runStart[0]!.run_id, AGENT_EVENT_KIND.toolCall],
    )
    assert.equal(calls.length, MAX_TOOL_REJECTS)
    assert.ok(calls.every((row) => row.payload.ok === false), 'REJECTED 行落 ok:false')
    assert.deepEqual(
      calls.map((row) => row.payload.resultSummary),
      [
        ...Array.from({ length: MAX_TOOL_REJECTS - 1 }, () => SECTION_TOOL_REJECTED_SUMMARY),
        SECTION_TOOL_FATAL_SUMMARY,
      ],
      '教师只看短语：前两次「已交回修正重试」，第三次（FATAL）「本节已暂停」',
    )
    const traces = await query<{ result: string }>(
      `SELECT result FROM agent_tool_traces
        WHERE thread_id = $1 AND run_id = $2 AND tool_name = 'write_figure_spec'`,
      [threadId, runStart[0]!.run_id],
    )
    assert.equal(traces.length, MAX_TOOL_REJECTS)
    assert.ok(
      traces.every((row) => /参数格式错误：figures：应为 JSON 数组/.test(row.result ?? '')),
      '字段级诊断原文留在追踪里',
    )
    const suspended = (await productionNotes(courseId, AGENT_NOTE_KIND.sectionSuspended)).filter(
      (row) => row.payload.sectionId === sectionId,
    )
    assert.ok(suspended.length >= 1)
    assert.match(String(suspended[0]?.payload.text ?? ''), /连续 3 次未通过检查/)
  } finally {
    mock.rejectFor = null
    // 收尾：挂起节重试追平，课程回到全完成态（后续用例假定前序课程都已跑完）。
    await retryProductionSectionInternal(courseId, sectionId).catch(() => undefined)
    await runWorkerOnce(workerHandlers, workerId())
  }
  await assertCourseDone(courseId)
})

test('MiniMax {"item":[...]} 协议变形自动无损归一化：一次通过不触发拒绝与挂起', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('协议归一课')
  const sectionId = sectionIds[0] ?? ''
  mock.rejectFor = {
    sectionId,
    tool: 'write_figure_spec',
    times: 1,
    product: {
      figures: {
        item: [
          {
            kind: 'diagram',
            caption: '筹码对照',
            template: 'chip-contrast',
            params: { title: '密集 vs 发散', leftLabel: '密集', rightLabel: '发散', leftCount: '12', rightCount: '8' },
          },
        ],
      },
    },
  }
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
    await assertCourseDone(courseId)
    const section = await listSections(courseId).then((rows) => rows.find((s) => s.section_id === sectionId))
    assert.equal(section?.run_attempts, 1)
    assert.equal(section?.run_last_error, null)
  } finally {
    mock.rejectFor = null
  }
})

test('ai_run 对账只认本轮：历史轮留下的孤儿行不被新轮冒领', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('对账课')
  const sectionId = sectionIds[0] ?? ''
  const section = (await listSections(courseId)).find((s) => s.section_id === sectionId)
  assert.ok(section)
  // 崩溃轮的隐形调用：status 停在 running、创建时间在回看窗（5s）之外。
  const orphanId = newId('aiRun')
  await query(
    `INSERT INTO ai_runs (id, source, task_key, ref_type, ref_id, model, provider, status, created_at)
     VALUES ($1, 'producer', 'content.section_agent', 'production_section', $2, 'orphan-model', 'Test', 'running',
             now() - interval '10 minutes')`,
    [orphanId, section.id],
  )
  assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
  await assertCourseDone(courseId)

  const claimed = await query<{ id: string }>(`SELECT id FROM agent_events WHERE ai_run_id = $1`, [orphanId])
  assert.deepEqual(claimed, [], '孤儿行不挂到本轮任何事件上')
  // 本轮自己的模型调用逐条对上账（一节 ≥6 次调用，每条工具行都挂到本轮 ai_run）。
  const own = await query<{ count: string }>(
    `SELECT COUNT(*)::int AS count FROM ai_runs WHERE ref_type = 'production_section' AND ref_id = $1 AND status = 'succeeded'`,
    [section.id],
  )
  assert.ok(Number(own[0]?.count ?? 0) >= 6, '本轮模型调用有账本')
})

test('可重试错误按节自动重试：attempts 上限内回 pending 立即重跑，烧满挂起', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('重试分级课')
  const deadId = sectionIds[0] ?? ''
  mock.failSection = deadId
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
    const rows = await listSections(courseId)
    const dead = rows.find((s) => s.section_id === deadId)
    const other = rows.find((s) => s.section_id === sectionIds[1])
    assert.equal(dead?.run_status, 'suspended', '模型连续不可用烧满 attempts 后挂起')
    assert.equal(dead?.run_attempts, 3, '尝试计数 3 次')
    assert.match(dead?.run_last_error ?? '', /injected failure/, '失败原因可见')
    assert.equal(other?.status, 'complete', '他节不受影响')
    const failedEvents = await productionNotes(courseId, AGENT_NOTE_KIND.sectionFailed)
    assert.ok(failedEvents.length >= 2, '每次自动重试都留痕')
    assert.ok(
      failedEvents.every((row) => String(row.payload.text ?? '').includes('自动重试中')),
      '自动重试留痕说明「还在重试」，不惊动教师',
    )
    assert.ok(
      failedEvents.every((row) => row.payload.retryable === false),
      '自动重试中的失败不可就地重试（引擎自己会重跑）',
    )
  } finally {
    mock.failSection = null
  }
  await retryProductionSectionInternal(courseId, deadId)
  assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
  await assertCourseDone(courseId)
})

test('LLM 侧失败的重试换新对话：对账清单当首条消息，已落库产物不重做', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('换新对话重试课')
  const flakyId = sectionIds[0] ?? ''
  // 首轮第 5 次模型调用失败（渐进披露下每次写工具前多一轮 load_tools）：
  // 教学设计与案例股已落库，图示起未做。
  mock.failSection = flakyId
  mock.failSectionAt = 5
  try {
    assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
  } finally {
    mock.failSection = null
    mock.failSectionAt = null
  }
  await assertCourseDone(courseId)
  const row = (await listSections(courseId)).find((s) => s.section_id === flakyId)
  assert.equal(row?.run_attempts, 2, '首轮 LLM 失败，换新对话重试一次成功')
  assert.equal(row?.run_last_error, null, '完成后失败原因清空')

  type Msg = { role?: string; content?: unknown }
  const mine = mock.calls.filter((call) => {
    const text = JSON.stringify(((call.body.messages as Msg[] | undefined) ?? [])[0]?.content ?? '')
    return text.includes(`course_id=${courseId}`) && text.includes(`section_id=${flakyId}`)
  })
  const messagesOf = (call: (typeof mine)[number]): Msg[] => (call.body.messages as Msg[]) ?? []
  assert.equal(String(messagesOf(mine[0]!)[1]?.content).trim(), '开始本节的制作。', '首轮是普通 kickoff')

  const RESYNC_HEAD = '上一轮运行未完成，本轮接着做'
  const retried = mine.filter((call) => messagesOf(call).some((m) => String(m.content ?? '').includes(RESYNC_HEAD)))
  assert.ok(retried.length >= 5, '重试轮有自己的模型调用')
  const first = messagesOf(retried[0]!)
  assert.equal(first.length, 2, '新对话只有 system + 一条用户消息（旧对话不续）')
  assert.match(String(first[0]?.content), /上一轮运行未完成。失败原因如下/, '系统提示词带失败原因块')
  const kickoff = String(first[1]?.content)
  assert.match(kickoff, /- 教学设计：已写\n  - 教学目标：/, '清单带已落库的教学设计全文')
  assert.match(kickoff, /- 案例股：已写（/, '清单带已落库的案例股')
  assert.match(kickoff, /- 图示：未写/, '未落库的照实说')
  for (const call of retried) {
    const text = JSON.stringify(call.body.messages)
    assert.ok(!text.includes('"name":"write_section_design"'), '不重做教学设计')
    assert.ok(!text.includes('"name":"write_case_stocks"'), '不重做案例股')
  }
  assert.ok(
    retried.some((call) => JSON.stringify(call.body.messages).includes('"name":"write_figure_spec"')),
    '从未完成的图示接着做',
  )
})

test('验收④ 两课并行：双 job 各自完整跑完互不污染', { skip }, async () => {
  const a = await seedApprovedCourse('并行课一')
  const b = await seedApprovedCourse('并行课二')

  const handled = await Promise.all([runWorkerOnce(workerHandlers, `${workerId()}-a`), runWorkerOnce(workerHandlers, `${workerId()}-b`)])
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

test('节动作门禁：重试只认挂起节——内部动作不经模型', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('门禁课')
  // 先消费 seedApprovedCourse 批准时入队的 job——本课还有制作任务在跑时，
  // 课程级互斥先挡（409 production_not_idle），不碰节状态。
  await assert.rejects(
    () => retryProductionSectionInternal(courseId, sectionIds[0] ?? ''),
    (err: unknown) =>
      err instanceof HttpError && err.status === 409 && err.code === 'production_not_idle',
  )
  assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
  await assertCourseDone(courseId)

  // 节不在挂起态：重试 409（完成节没有「审阅/重做」动作——节做完不问审阅）。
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
  const { courseId } = await seedApprovedCourse('停止课')
  mock.delayMs = 250
  try {
    const running = runWorkerOnce(workerHandlers, workerId())
    await waitFor(
      async () => (await listSections(courseId)).some((s) => s.run_status === 'running'),
    )
    const stop = await stopProductionInternal(courseId)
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

  // 课程级总计划：被停节不得残留在 active，应回退为 pending（未开跑的节无 plan_item，同样保持 pending）。
  const stopThreadId = await openProductionThread(courseId)
  const stopPlanItems = await query<EventRow>(
    `SELECT kind, payload, seq, run_id, ai_run_id FROM agent_events
      WHERE thread_id = $1 AND run_id IS NULL AND kind = 'plan_item'
      ORDER BY seq ASC`,
    [stopThreadId],
  )
  const stopState = new Map<string, string>()
  for (const row of stopPlanItems) stopState.set(String(row.payload.itemId), String(row.payload.state))
  for (const section of stopped) {
    const state = stopState.get(planItemIdOf(section.section_id)) ?? 'pending'
    assert.equal(state, 'pending', `被停节 ${section.section_id} 总计划回到 pending`)
  }

  // 完成节的 attempts 快照：继续时不得重跑它们。
  const doneAttempts = new Map(
    sections.filter((s) => s.status === 'complete').map((s) => [s.section_id, s.run_attempts]),
  )

  await resumeProductionInternal(courseId)
  const job2 = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
  assert.equal(job2?.status, 'queued', '继续制作重新入队')
  assert.notEqual(job2?.id, job?.id, '终态 job 不复活，新建一行')

  assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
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
  assert.equal(stop.sectionId, null, '尚未开跑，停止点没有节')
  const stoppedJob = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
  assert.equal(stoppedJob?.status, 'canceled')
  // 没有停止点就不发「如何继续」确认卡——没有卡可答。
  const asks = await query<{ count: string }>(
    `SELECT COUNT(*)::int AS count FROM agent_events e
       JOIN agent_threads t ON t.id = e.thread_id
      WHERE t.course_id = $1 AND e.kind = 'ask'`,
    [courseId],
  )
  assert.equal(Number(asks[0]?.count ?? 0), 0, '排队中停止不补发确认卡')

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
  assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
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
    const running = runWorkerOnce(workerHandlers, workerId())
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
  await runWorkerOnce(workerHandlers, workerId())
  await assertCourseDone(courseId)
})

test('过程入对话流（v9 主流形态）：课程级总执行计划（run_id=null）+ 节轮活动行→run_ended，零节级 todo_write 与审阅卡', { skip }, async () => {
  const { courseId, sectionIds } = await seedApprovedCourse('事件课')
  assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)

  const threadId = await openProductionThread(courseId)
  const rows = await query<EventRow>(
    `SELECT kind, payload, seq, run_id, ai_run_id FROM agent_events WHERE thread_id = $1 ORDER BY seq ASC`,
    [threadId],
  )
  assert.ok(rows.length > 0, '有过程事件')

  // 词表封闭：全部事件 kind 都在契约词表里（九步 step_* / model_call 聚合行彻底退场）。
  const vocabulary = Object.values(AGENT_EVENT_KIND) as string[]
  for (const row of rows) {
    assert.ok(vocabulary.includes(row.kind), `未登记的事件 kind：${row.kind}`)
  }

  // 本轮起点：production_started 带节级文案。
  const started = rows.find(
    (row) => row.kind === AGENT_EVENT_KIND.note && row.payload.noteKind === AGENT_NOTE_KIND.productionStarted,
  )
  assert.ok(started, '有本轮起点事件')
  assert.match(String(started?.payload.text ?? ''), /每节一次/)

  // 课程级总执行计划：全线程恰一条 plan 且 run_id IS NULL，条目与全量节一一对应。
  const sections = await listSections(courseId)
  const allPlans = rows.filter((row) => row.kind === AGENT_EVENT_KIND.plan)
  assert.equal(allPlans.length, 1, '全线程恰一条课程级总计划')
  assert.equal(allPlans[0]?.run_id, null, '总计划不绑定单节 run_id')
  assert.ok(Number(allPlans[0]?.seq) > Number(started?.seq), '总计划紧随制作开始落流')
  const coursePlan = allPlans[0]?.payload as {
    title: string | null
    items: { id: string; label: string; group: string | null }[]
  }
  assert.equal(coursePlan.title, null)
  assert.deepEqual(
    coursePlan.items,
    sections.map((section) => ({
      id: planItemIdOf(section.section_id),
      label: section.title,
      group: '第一章 什么是趋势',
    })),
    '总计划条目按目录顺序覆盖全量节，并以所属章名分组（节标题是章内序号，脱离章读不懂）',
  )

  const allPlanItems = rows.filter((row) => row.kind === AGENT_EVENT_KIND.planItem)
  assert.ok(allPlanItems.every((row) => row.run_id === null), '所有 plan_item 均归属课程级总计划')
  for (const sectionId of sectionIds) {
    const states = allPlanItems
      .filter((row) => row.payload.itemId === planItemIdOf(sectionId))
      .map((row) => String(row.payload.state))
    assert.deepEqual(states, ['active', 'done'], `节 ${sectionId} 在总计划中经历 active → done`)
  }

  // 每节一个显式轮次（arch/08 §4.2）：run_started{production, sectionId} 开、
  // 节内不再写 plan/plan_item 也不调 todo_write、run_ended 收口——节做完不问审阅。
  for (const sectionId of sectionIds) {
    const runStart = rows.find(
      (row) => row.kind === AGENT_EVENT_KIND.runStarted && row.payload.sectionId === sectionId,
    )
    assert.ok(runStart, '节轮有 run_started')
    assert.equal(runStart?.payload.runKind, 'production')
    assert.ok(runStart?.run_id, '节轮带 run_id（前端按它折叠节工作块）')
    const runRows = rows.filter((row) => row.run_id === runStart?.run_id)

    assert.equal(
      runRows.filter((row) => row.kind === AGENT_EVENT_KIND.plan || row.kind === AGENT_EVENT_KIND.planItem).length,
      0,
      '节轮内零 plan / plan_item（总计划已解耦到课程级）',
    )

    // 活动行（统一可折叠形态）：tool_call 带人话 label / op / 模型调用账目，且无 todo_write。
    const toolCalls = runRows.filter((row) => row.kind === AGENT_EVENT_KIND.toolCall)
    assert.ok(toolCalls.length >= 8, '八个产物工具都有留痕')
    assert.ok(
      toolCalls.every((row) => row.payload.name !== 'todo_write'),
      '节级 Agent 不再调用 todo_write',
    )
    assert.ok(toolCalls.every((row) => String(row.payload.label ?? '').length > 0), '工具行有人话工序名')
    assert.ok(
      toolCalls.every((row) => ['read', 'write', 'search', 'action'].includes(String(row.payload.op))),
      '工具行带操作类别',
    )
    assert.ok(
      toolCalls.every((row) => typeof row.ai_run_id === 'string' && row.ai_run_id.length > 0),
      '工具行挂模型调用账目',
    )

    // 逐迭代叙述与思考（主流 Agent 形态）：assistant_message 带节标识。
    const narration = runRows.filter((row) => row.kind === AGENT_EVENT_KIND.assistantMessage)
    assert.ok(narration.length > 0, '动作前叙述已逐迭代落库')
    assert.ok(
      narration.every((row) => row.payload.sectionTitle === runStart?.payload.sectionTitle),
      '叙述带节标识（sectionTitle）',
    )
    const thinking = runRows.filter((row) => row.kind === AGENT_EVENT_KIND.thinking)
    assert.ok(thinking.length > 0, '思考帧落库')

    // 轮次收口：run_ended 恰好一条、outcome completed。
    const ended = runRows.filter((row) => row.kind === AGENT_EVENT_KIND.runEnded)
    assert.equal(ended.length, 1, '轮次恰好收口一次')
    assert.equal(ended[0]?.payload.outcome, 'completed')
  }

  // 节完成不问审阅：全程零确认卡（做完直接进下一节，没有服务端补发的审阅提问）。
  const asks = rows.filter((row) => row.kind === AGENT_EVENT_KIND.ask)
  assert.equal(asks.length, 0, '不逐节问「审阅通过」')

  // live 行用后即清：轮次结束后生产行（`${threadId}#production`）不存在。
  const liveRows = await query<{ thread_id: string }>(
    `SELECT thread_id FROM agent_live_turns WHERE thread_id = $1`,
    [`${threadId}#production`],
  )
  assert.equal(liveRows.length, 0, '生产行的 live 已清')

  // 本轮小结：总账一句话（挂起节零只报完成数）。
  const summary = rows.find(
    (row) => row.kind === AGENT_EVENT_KIND.note && row.payload.noteKind === AGENT_NOTE_KIND.productionCompleted,
  )
  assert.ok(summary, '有本轮收尾事件')
  assert.match(String(summary?.payload.text ?? ''), /2\/2 节完成/)
  assert.equal(summary?.payload.level, 'ok')

  // 全部完成后：没有在跑的制作任务，停止被挡。
  await assert.rejects(
    () => stopProductionInternal(courseId),
    (err: unknown) =>
      err instanceof HttpError && err.status === 409 && err.code === 'production_not_running',
  )
})

test('composer 停止键停制作：对话车道空闲时转到制作——停止请求挂上 job、留痕带节级停止点、「如何继续」卡绑定继续动作、连点幂等', { skip }, async () => {
  const { teacher, courseId } = await seedApprovedCourse('停止留痕课')
  mock.delayMs = 250
  let stopPoint = { sectionId: null as string | null, sectionTitle: null as string | null }
  try {
    const running = runWorkerOnce(workerHandlers, workerId())
    await waitFor(
      async () => (await listSections(courseId)).some((s) => s.run_status === 'running'),
    )
    // 制作期没有在途对话任务：stopAgentRun（composer 停止键）转到制作车道。
    assert.deepEqual(await stopAgentRun(teacher, courseId, 'production'), { stopped: true })
    const mid = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
    assert.equal(mid?.status, 'running', '停止请求下达后 job 仍在跑')
    assert.equal(mid?.cancel_requested, true, '停止请求已挂在 job 上')
    // 连点 / 停止键与确认卡先后触发：停止请求已挂着 → 幂等，不重复留痕与补卡。
    assert.deepEqual(await stopAgentRun(teacher, courseId, 'production'), { stopped: true })
    stopPoint = await stopProductionInternal(courseId)
    assert.ok(stopPoint.sectionId, '停止点带节')
    await running
  } finally {
    mock.delayMs = 0
  }

  // 停止请求落在工具边界：当前节的产物事件落在停止留痕之后属正常（边界语义），
  // 所以断言「存在带节信息的停止留痕」，不断言它是线程最后一条事件。
  const stopped = await productionNotes(courseId, AGENT_NOTE_KIND.productionStopped)
  assert.ok(stopped[0], '停止留痕已落对话流')
  assert.equal(stopped.length, 1, '连点不重复留痕')
  assert.equal(stopped[0]?.payload.sectionId, stopPoint.sectionId, '停止留痕带节 id')
  assert.equal(stopped[0]?.payload.sectionTitle, stopPoint.sectionTitle, '停止留痕带节标题')

  // 「如何继续」确认卡（arch/08 §4.2）：「继续制作」绑定确定性动作，
  // 由答案处理器执行——不经模型（红线）。
  const asks = await query<{ payload: Record<string, unknown> }>(
    `SELECT e.payload FROM agent_events e
       JOIN agent_threads t ON t.id = e.thread_id
      WHERE t.course_id = $1 AND e.kind = 'ask' AND e.payload->>'source' = 'server'
        AND e.payload->>'question' LIKE '制作停在%'
      ORDER BY e.seq ASC`,
    [courseId],
  )
  assert.equal(asks.length, 1, '停止后补发「如何继续」确认卡，连点不重复')
  const ask = asks[0]
  assert.match(String(ask?.payload.question ?? ''), /制作停在「/)
  const options = ask?.payload.options as { label: string; action?: string }[]
  assert.equal(options[0]?.action, AGENT_BOUND_ACTION.resumeProduction, '「继续制作」绑定确定性动作')

  // 继续留痕也入对话流。
  await resumeProductionInternal(courseId)
  const resumed = await productionNotes(courseId, AGENT_NOTE_KIND.productionResumed)
  assert.ok(resumed[0], '继续动作留痕')
  // 消费续跑 job，避免占住队列。
  assert.equal(await runWorkerOnce(workerHandlers, workerId()), true)
  await assertCourseDone(courseId)
})

test('工作区带目录树：大纲页签按章/节两级呈现层级（sections 只有叶子）', { skip }, async () => {
  const { teacherId, courseId } = await seedApprovedCourse('目录树课')
  const workspace = await getProductionWorkspaceInternal(courseId)

  // sections 只有叶子节（标题带章内节号前缀），outline 带全树。
  assert.equal(workspace.sections.length, 2)
  assert.equal(workspace.outline.length, 3)
  const chapter = workspace.outline.find((node) => node.level === 1)
  const lesson = workspace.outline.find((node) => node.level === 2)
  assert.equal(chapter?.title, '第一章 什么是趋势')
  assert.equal(lesson?.parentId, chapter?.id)
  // 节号 = 目录叶子节点 id：树上的节行与节行一一对应。
  for (const section of workspace.sections) {
    assert.ok(workspace.outline.some((node) => node.id === section.sectionId))
  }

  // 没有目录树的课（无目标无目录）：outline 空数组，前端回退平铺。
  const bare = await createCourse(teacherId, '无目录课')
  const bareWorkspace = await getProductionWorkspaceInternal(bare.id)
  assert.deepEqual(bareWorkspace.outline, [])
  assert.equal(bareWorkspace.pct, 0)
})
