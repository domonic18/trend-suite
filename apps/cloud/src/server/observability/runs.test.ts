import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { AGENT_EVENT_KIND, type SessionUser } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { HttpError } from '@/server/lib/http'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { ensureCourseThread, insertEvent } from '@/server/agent-runtime/repo'
import { formatRunTraceJsonl, getAgentRunTrace, listAgentRuns } from './runs'
import { traceWriterFor } from './trace'
import { getUsageReport } from './usage'

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')

function actorOf(id: string, role: SessionUser['role']): SessionUser {
  return { id, role, username: `u_${id.slice(0, 6)}`, displayName: null } as SessionUser
}

async function insertAiRun(input: {
  id: string
  courseId: string
  model?: string
  taskKey?: string
  status?: string
  tokensIn?: number
  tokensOut?: number
  tokensCached?: number
  tokensReasoning?: number
  latencyMs?: number
}): Promise<void> {
  await query(
    `INSERT INTO ai_runs (id, source, task_key, ref_type, ref_id, model, provider, status,
       tokens_in, tokens_out, tokens_cached, tokens_reasoning, latency_ms, course_id, created_at, finished_at)
     VALUES ($1, 'producer', $2, 'course', $3, $4, 'openai-compat', $5, $6, $7, $8, $9, $10, $3, now(), now())`,
    [
      input.id,
      input.taskKey ?? 'content.section_agent',
      input.courseId,
      input.model ?? 'deepseek-reasoner',
      input.status ?? 'succeeded',
      input.tokensIn ?? 100,
      input.tokensOut ?? 50,
      input.tokensCached ?? 20,
      input.tokensReasoning ?? 15,
      input.latencyMs ?? 1200,
    ],
  )
}

let producerA: SessionUser
let operator: SessionUser
let admin: SessionUser
let courseA: string
let courseB: string
let runPlanDone: string
let runSectionFailed: string
let runProdRunning: string
let runOtherCourse: string
let aiRunPlan1: string
let aiRunUnlinked: string

before(async () => {
  if (!url) return
  await resetTestDatabase()
  const a = await createAccount({ username: 'runs_a', password: 'Passw0rd!x', role: 'producer' })
  const b = await createAccount({ username: 'runs_b', password: 'Passw0rd!x', role: 'producer' })
  const op = await createAccount({ username: 'runs_op', password: 'Passw0rd!x', role: 'operator' })
  const ad = await createAccount({ username: 'runs_adm', password: 'Passw0rd!x', role: 'admin' })
  producerA = actorOf(a.id, 'producer')
  operator = actorOf(op.id, 'operator')
  admin = actorOf(ad.id, 'admin')

  courseA = (await createCourse(a.id, '趋势交易甲')).id
  courseB = (await createCourse(b.id, '趋势交易乙')).id

  const threadA = (await ensureCourseThread(courseA, 'plan'))!
  const threadB = (await ensureCourseThread(courseB, 'production'))!

  // 1) courseA: 方案对话完成轮（单次 ai_run_id 关联 thinking + assistant + tool_call，验证去重计费）
  runPlanDone = 'run_plan_done_01'
  aiRunPlan1 = 'air_runs_plan_01'
  await insertAiRun({
    id: aiRunPlan1,
    courseId: courseA,
    taskKey: 'content.curriculum',
    tokensIn: 300,
    tokensOut: 120,
    tokensCached: 80,
    tokensReasoning: 40,
    latencyMs: 900,
  })
  await insertEvent(threadA.id, AGENT_EVENT_KIND.runStarted, { runKind: 'plan' }, { runId: runPlanDone })
  await insertEvent(threadA.id, AGENT_EVENT_KIND.userMessage, { text: '帮我规划大纲' }, { runId: runPlanDone })
  await insertEvent(
    threadA.id,
    AGENT_EVENT_KIND.thinking,
    { text: '先查看课程已有素材与大纲', durationMs: 320 },
    { runId: runPlanDone, aiRunId: aiRunPlan1 },
  )
  await insertEvent(
    threadA.id,
    AGENT_EVENT_KIND.toolCall,
    {
      callId: 'call_plan_1',
      name: 'get_plan',
      label: '读取课程方案',
      op: 'read',
      ok: true,
      durationMs: 45,
      argsSummary: '{}',
      resultSummary: '已读取 3 章大纲',
    },
    { runId: runPlanDone, aiRunId: aiRunPlan1 },
  )
  const writePlanTrace = traceWriterFor({
    threadId: threadA.id,
    runId: runPlanDone,
    courseId: courseA,
    lane: 'chat',
  })
  await writePlanTrace({
    callId: 'call_plan_1',
    toolName: 'get_plan',
    rawArgs: { courseId: courseA, api_key: 'sk-should-redact' },
    rawResult: '大纲含 3 章，Authorization: Bearer secret-xyz',
    ok: true,
    latencyMs: 45,
    aiRunId: aiRunPlan1,
  })
  await insertEvent(
    threadA.id,
    AGENT_EVENT_KIND.assistantMessage,
    { text: '已为你整理 3 章方案。' },
    { runId: runPlanDone, aiRunId: aiRunPlan1 },
  )
  await insertEvent(
    threadA.id,
    AGENT_EVENT_KIND.ask,
    { askId: 'ask_1', source: 'agent', question: '确认大纲吗？', options: [{ id: 'ok', label: '确认' }] },
    { runId: runPlanDone },
  )
  await insertEvent(
    threadA.id,
    AGENT_EVENT_KIND.runEnded,
    { outcome: 'completed', summary: '方案初稿已生成' },
    { runId: runPlanDone },
  )

  // 2) courseA: 逐节生产失败轮（含工具失败 + failed 收口）
  runSectionFailed = 'run_sec_fail_02'
  const aiRunSec = 'air_runs_sec_02'
  await insertAiRun({
    id: aiRunSec,
    courseId: courseA,
    taskKey: 'content.section_agent',
    tokensIn: 500,
    tokensOut: 200,
    tokensCached: 0,
    tokensReasoning: 0,
    latencyMs: 2100,
  })
  await insertEvent(
    threadA.id,
    AGENT_EVENT_KIND.runStarted,
    { sectionId: 'sec_001', sectionTitle: '第一节：识别趋势' },
    { runId: runSectionFailed },
  )
  await insertEvent(
    threadA.id,
    AGENT_EVENT_KIND.toolCall,
    {
      callId: 'call_sec_err',
      name: 'write_section_draft',
      label: '写入节正文',
      op: 'write',
      ok: false,
      durationMs: 120,
      resultSummary: '缺少配图引用',
    },
    { runId: runSectionFailed, aiRunId: aiRunSec },
  )
  await insertEvent(
    threadA.id,
    AGENT_EVENT_KIND.runEnded,
    { outcome: 'failed', summary: '三连拒挂起' },
    { runId: runSectionFailed },
  )

  // 3) courseA: 制作对话进行中（无 run_ended）
  runProdRunning = 'run_prod_live_03'
  await insertEvent(
    threadA.id,
    AGENT_EVENT_KIND.runStarted,
    { runKind: 'production' },
    { runId: runProdRunning },
  )
  await insertEvent(
    threadA.id,
    AGENT_EVENT_KIND.thinking,
    { text: '正在检查制作进度' },
    { runId: runProdRunning },
  )

  // 4) courseB: 他人课程的等待轮（suspended）
  runOtherCourse = 'run_other_wait_04'
  await insertEvent(
    threadB.id,
    AGENT_EVENT_KIND.runStarted,
    { runKind: 'production' },
    { runId: runOtherCourse },
  )
  await insertEvent(
    threadB.id,
    AGENT_EVENT_KIND.runEnded,
    { outcome: 'suspended', summary: '等待教师确认' },
    { runId: runOtherCourse },
  )

  // 5) 一条无关联 agent_events 的 ai_run，用于验证 usage.ts 的 agentRunId 关联区分
  aiRunUnlinked = 'air_runs_unlinked_05'
  await insertAiRun({ id: aiRunUnlinked, courseId: courseA, tokensIn: 10, tokensOut: 5 })
})

test('admin 列表聚合：车道/状态映射、去重 Token 统计与多维筛选', { skip }, async () => {
  const all = await listAgentRuns(admin, { limit: 30 })
  assert.equal(all.items.length, 4)
  assert.equal(all.nextCursor, null)
  // 按最新（first_seq 倒序）返回
  assert.deepEqual(
    all.items.map((r) => r.runId),
    [runOtherCourse, runProdRunning, runSectionFailed, runPlanDone],
  )
  assert.deepEqual(
    all.courses.map((c) => c.courseId).sort(),
    [courseA, courseB].sort(),
  )

  const plan = all.items.find((r) => r.runId === runPlanDone)!
  assert.equal(plan.lane, 'plan_chat')
  assert.equal(plan.status, 'done')
  assert.equal(plan.stepCount, 7)
  assert.equal(plan.toolCallCount, 1)
  assert.equal(plan.errorCount, 0)
  // 同一 ai_run_id 挂了 3 条事件，必须去重为 1 次调用、Token 不翻倍
  assert.equal(plan.modelCallCount, 1)
  assert.equal(plan.totalTokensIn, 300)
  assert.equal(plan.totalTokensOut, 120)
  assert.equal(plan.totalTokensCached, 80)
  assert.equal(plan.totalTokensReasoning, 40)
  assert.equal(plan.summary, '方案初稿已生成')

  const sec = all.items.find((r) => r.runId === runSectionFailed)!
  assert.equal(sec.lane, 'section')
  assert.equal(sec.sectionTitle, '第一节：识别趋势')
  assert.equal(sec.status, 'failed')
  assert.equal(sec.errorCount, 2)

  const live = all.items.find((r) => r.runId === runProdRunning)!
  assert.equal(live.lane, 'prod_chat')
  assert.equal(live.status, 'running')
  assert.equal(live.endedAt, null)
  assert.equal(live.durationMs, null)

  const wait = all.items.find((r) => r.runId === runOtherCourse)!
  assert.equal(wait.status, 'waiting')

  // 按 lane / status / courseId 筛选，且 courses 候选保持完整
  const onlySection = await listAgentRuns(admin, { lane: 'section', limit: 30 })
  assert.deepEqual(onlySection.items.map((r) => r.runId), [runSectionFailed])
  assert.equal(onlySection.courses.length, 2)

  const onlyFailed = await listAgentRuns(admin, { status: 'failed', limit: 30 })
  assert.deepEqual(onlyFailed.items.map((r) => r.runId), [runSectionFailed])

  const onlyCourseA = await listAgentRuns(admin, { courseId: courseA, limit: 30 })
  assert.equal(onlyCourseA.items.length, 3)
})

test('keyset 游标分页无重无漏，非法游标抛 400', { skip }, async () => {
  const page1 = await listAgentRuns(admin, { limit: 2 })
  assert.equal(page1.items.length, 2)
  assert.ok(page1.nextCursor !== null)

  const page2 = await listAgentRuns(admin, { limit: 2, cursor: page1.nextCursor })
  assert.equal(page2.items.length, 2)
  assert.equal(page2.nextCursor, null)

  assert.deepEqual(
    [...page1.items, ...page2.items].map((r) => r.runId),
    [runOtherCourse, runProdRunning, runSectionFailed, runPlanDone],
  )

  await assert.rejects(
    listAgentRuns(admin, { limit: 10, cursor: 'not-a-seq' }),
    (err) => err instanceof HttpError && err.status === 400,
  )
})

test('详情页合并 agent_events + agent_tool_traces（已脱敏）+ ai_runs，并支持 JSONL 导出', { skip }, async () => {
  const trace = await getAgentRunTrace(admin, runPlanDone)
  assert.equal(trace.run.runId, runPlanDone)
  assert.equal(trace.run.modelCallCount, 1)
  assert.equal(trace.run.totalTokensIn, 300)
  assert.equal(trace.steps.length, 7)

  const toolStep = trace.steps.find((s) => s.kind === AGENT_EVENT_KIND.toolCall)!
  assert.equal(toolStep.group, 'tool')
  assert.equal(toolStep.toolName, 'get_plan')
  assert.equal(toolStep.callId, 'call_plan_1')
  assert.deepEqual(toolStep.args, { courseId: courseA, api_key: '[REDACTED]' })
  assert.equal(toolStep.result, '大纲含 3 章，Authorization: Bearer [REDACTED]')
  assert.equal(toolStep.truncated, false)
  assert.equal(toolStep.modelMeta?.aiRunId, aiRunPlan1)
  assert.equal(toolStep.modelMeta?.tokensCached, 80)

  const thinkStep = trace.steps.find((s) => s.kind === AGENT_EVENT_KIND.thinking)!
  assert.equal(thinkStep.group, 'thinking')
  assert.equal(thinkStep.durationMs, 320)
  assert.equal(thinkStep.modelMeta?.tokensReasoning, 40)

  const askStep = trace.steps.find((s) => s.kind === AGENT_EVENT_KIND.ask)!
  assert.equal(askStep.group, 'question')
  assert.equal(askStep.toolName, 'ask_question')

  const jsonl = formatRunTraceJsonl(trace)
  const lines = jsonl.trimEnd().split('\n').map((l) => JSON.parse(l) as { type: string })
  assert.equal(lines.length, 1 + trace.steps.length)
  assert.equal(lines[0]?.type, 'run')
  assert.equal(lines[1]?.type, 'step')
})

test('RBAC 隔离：producer 仅见本人课程，跨课详情 403；operator 全局只读；不存在 404', { skip }, async () => {
  const mine = await listAgentRuns(producerA, { limit: 30 })
  assert.equal(mine.items.length, 3)
  assert.ok(mine.items.every((r) => r.courseId === courseA))
  assert.deepEqual(mine.courses.map((c) => c.courseId), [courseA])

  const crossList = await listAgentRuns(producerA, { courseId: courseB, limit: 30 })
  assert.equal(crossList.items.length, 0)

  await assert.rejects(
    getAgentRunTrace(producerA, runOtherCourse),
    (err) => err instanceof HttpError && err.status === 403,
  )

  const ownDetail = await getAgentRunTrace(producerA, runPlanDone)
  assert.equal(ownDetail.run.courseId, courseA)

  const opDetail = await getAgentRunTrace(operator, runOtherCourse)
  assert.equal(opDetail.run.courseId, courseB)

  await assert.rejects(
    getAgentRunTrace(admin, 'run_does_not_exist'),
    (err) => err instanceof HttpError && err.status === 404,
  )
})

test('usage 明细表正确回填 agentRunId（关联行有值、孤立行 null）', { skip }, async () => {
  const report = await getUsageReport(admin, { courseId: courseA, page: 1, pageSize: 25 })
  const linked = report.items.find((i) => i.id === aiRunPlan1)
  const unlinked = report.items.find((i) => i.id === aiRunUnlinked)
  assert.equal(linked?.agentRunId, runPlanDone)
  assert.equal(unlinked?.agentRunId, null)
})
