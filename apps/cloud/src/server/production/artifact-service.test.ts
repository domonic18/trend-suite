import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { ARTIFACT_MAX_BYTES, type InteractiveArtifactBrief } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { createModelEntry, updateTaskBinding } from '@/server/models/service'
import * as widgetsRepo from '@/server/content/widgets/repo'
import { artifactUnavailableReason, generateAndPersistArtifacts } from './artifact-service'
import { ARTIFACT_THINKING_MAX_CHARS } from './limits'

/**
 * 互动实验工艺（arch/05 §6「互动实验」/ arch/06 §11.1）：预检不过不动创意模型；
 * 坏产出带反馈重试一次；两次仍不过判失败；创意模型不可用降级（不落库、剩余
 * brief 不再烧）；创意槽位未绑定时回落节制作 Agent 的绑定。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'

const SECTION_ID = '1-1'
const CODE = '600519'
const ROW_ID = 'sec_test_row'

const GOOD_HTML =
  '<style>.lab{color:var(--p-ink)}</style>' +
  '<div class="lab"><input id="pos" type="range" min="10" max="100"><output id="out"></output></div>' +
  '<script>(function(){var pos=document.getElementById("pos");var out=document.getElementById("out");' +
  'function render(){out.textContent=pos.value+"%"}pos.addEventListener("input",render);render()})();</script>'
const BAD_HTML = `${GOOD_HTML}<script>fetch("https://example.invalid")</script>`

let seeded: { courseId: string; unitId: string } | null = null

function brief(overrides: Partial<InteractiveArtifactBrief> = {}): InteractiveArtifactBrief {
  assert.ok(seeded, '先 seedAll()')
  return {
    key: 'position-lab',
    title: '仓位与回撤实验',
    citations: [seeded.unitId],
    goal: '体会仓位轻重对账户回撤的影响，建立轻仓意识。',
    design: '一个仓位滑块（10%~100%），拖动后即时显示回撤 10% 时账户缩水比例，并给一句结论。',
    stockCodes: [CODE],
    sizeHint: 'compact',
    ...overrides,
  }
}

/** 每个用例独立建课：课程 id 随机，素材单元 id 由课程 id 派生（与 mock-llm 同口径）。 */
async function seedAll(): Promise<{ courseId: string; unitId: string }> {
  await resetTestDatabase()
  const teacher = await createAccount({ username: `tushhi-${randomBytes(4).toString('hex')}`, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(teacher.id, '互动实验工艺课')
  const courseId = course.id
  const unitId = `su_${createHash('sha256').update(courseId).digest('hex').slice(0, 16)}`
  const assetId = newId('mediaAsset')
  await query(
    `INSERT INTO media_assets (id, course_id, original_name, source_path, status, duration_s)
     VALUES ($1, $2, 'seed.mp4', 'sources/nowhere/source', 'ready', 60)`,
    [assetId, courseId],
  )
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, visual_desc, extra, chunk_index)
     VALUES ($1, $2, $3, 20000, 50000, '讲师手绘趋势线。', '讲师手绘趋势线', '{}', 0)`,
    [unitId, courseId, assetId],
  )
  await query(
    `INSERT INTO section_case_stocks
       (id, course_id, section_id, code, name, exchange, period, window_start, window_end)
     VALUES ($1, $2, $3, $4, '贵州茅台', 'SH', '1w', '2023-01-01', '2023-12-31')`,
    [newId('caseStock'), courseId, SECTION_ID, CODE],
  )
  for (const [index, day] of ['2023-01-06', '2023-05-05', '2023-06-02'].entries()) {
    await query(
      `INSERT INTO quote_bars (code, period, trade_date, open, high, low, close, volume)
       VALUES ($1, '1w', $2::date, $3, $4, $5, $6, $7)`,
      [CODE, day, 100 + index, 105 + index, 99 + index, 103 + index, 1000],
    )
  }
  seeded = { courseId, unitId }
  return seeded
}

/** 只绑节制作 Agent（创意槽位未绑 → 回落）；返回模型 baseUrl 供 fetch 断言。 */
async function seedSectionModelOnly(): Promise<string> {
  const entry = await createModelEntry({
    name: '节制作占位模型',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'openai',
    model: 'test-model',
    baseUrl: 'https://section.example.com',
    apiKey: 'sk-test-key',
  })
  await updateTaskBinding({ task: 'content.section_agent', primaryModelId: entry.id, backupModelId: null })
  return 'https://section.example.com'
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

type Step =
  | string
  | number
  | { reasoning?: string; content?: string; finish?: 'stop' | 'length' }

/**
 * 按序弹出的模型应答脚本；记下每次请求的 url 与 body。
 * 创意槽位走流式（runLlmTextStream）：字符串/对象步进回 SSE 流（正文拆两片喂解析器），
 * 数字步进回 HTTP 错误状态。
 */
function scriptedFetch(steps: Step[]) {
  const calls: { url: string; body: string }[] = []
  const fetchImpl = async (reqUrl: string, init: RequestInit) => {
    calls.push({ url: reqUrl, body: String(init.body) })
    const step = steps.shift()
    if (step === undefined) throw new Error('脚本耗尽：出现未预期的模型调用')
    if (typeof step === 'number') return jsonResponse({ error: 'boom' }, step)
    const content = typeof step === 'string' ? step : step.content
    const reasoning = typeof step === 'string' ? undefined : step.reasoning
    const finish = typeof step === 'string' ? 'stop' : (step.finish ?? 'stop')
    const frames: unknown[] = []
    if (reasoning !== undefined) frames.push({ choices: [{ delta: { reasoning_content: reasoning } }] })
    if (content !== undefined) {
      const mid = Math.ceil(content.length / 2)
      frames.push({ choices: [{ delta: { content: content.slice(0, mid) } }] })
      frames.push({ choices: [{ delta: { content: content.slice(mid) } }] })
    }
    frames.push({
      choices: [{ delta: {}, finish_reason: finish }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    })
    const body = frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n'
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  return { calls, fetchImpl }
}

test('一次过：预检 → 创意调用回落节制作 Agent 绑定 → 剥围栏 → 落库 + 记账', { skip }, async () => {
  const { courseId } = await seedAll()
  const baseUrl = await seedSectionModelOnly()
  const fetch = scriptedFetch(['```html\n' + GOOD_HTML + '\n```'])
  const briefs = [brief()]

  const result = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs,
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(result.outcomes.length, 1)
  assert.ok(result.outcomes[0]?.ok)
  assert.equal(result.persisted, 1)
  assert.deepEqual(result.issues, [])
  assert.equal(result.unavailable, null)

  assert.equal(fetch.calls.length, 1)
  assert.equal(fetch.calls[0]?.url, `${baseUrl}/chat/completions`)
  const body = fetch.calls[0]?.body ?? ''
  assert.ok(!body.includes('response_format'), '纯文本任务不带 JSON 模式')
  assert.ok(body.includes('"stream":true'), '创意槽位走流式（思考超限可提前中止）')
  assert.ok(body.includes('"max_tokens":64000'), '创意槽位按「思考 + 正文」合计给预算（limits.ts 档位）')
  assert.ok(body.includes('排版与视觉指引'), 'system 带排版与视觉指引（富内容块工艺，由量表第 6 维承接）')
  assert.ok(!body.includes('篇幅纪律'), '篇幅硬限（控件数 / 主图数 / 行数）已从提示词移除——harness 打薄')
  assert.ok(body.includes('仓位与回撤实验'), '提示词带实验标题')
  assert.ok(body.includes('600519'), '提示词带真实行情清单（代码 / 窗口 / 根数）')
  assert.ok(body.includes('2023-01-01 ~ 2023-12-31'))
  assert.ok(!body.includes('104'), '行情数值不进提示词')

  const rows = await widgetsRepo.listWidgets(courseId, SECTION_ID)
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.type, 'interactive-artifact')
  assert.equal(rows[0]?.code, 'position-lab')

  const runs = await query<{ task_key: string; summary: string; ref_type: string; ref_id: string; status: string }>(
    `SELECT task_key, summary, ref_type, ref_id, status FROM ai_runs WHERE ref_type = 'production_section' AND ref_id = $1`,
    [ROW_ID],
  )
  assert.equal(runs.length, 1)
  assert.equal(runs[0]?.task_key, 'content.courseware_creative', '创意调用记自己的 task_key（不被节迭代冒领）')
  assert.match(runs[0]?.summary ?? '', /^artifact: /)
  assert.equal(runs[0]?.status, 'succeeded')
})

test('创意槽位有绑定优先于回落节制作 Agent', { skip }, async () => {
  const { courseId } = await seedAll()
  await seedSectionModelOnly()
  const creative = await createModelEntry({
    name: '创意占位模型',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'openai',
    model: 'creative-model',
    baseUrl: 'https://creative.example.com',
    apiKey: 'sk-test-key',
  })
  await updateTaskBinding({ task: 'content.courseware_creative', primaryModelId: creative.id, backupModelId: null })
  const fetch = scriptedFetch([GOOD_HTML])

  const result = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [brief()],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(result.persisted, 1)
  assert.equal(fetch.calls[0]?.url, 'https://creative.example.com/chat/completions')
  assert.ok((fetch.calls[0]?.body ?? '').includes('"model":"creative-model"'))
})

test('坏→好：首版被安检拒 → 逐条反馈重试一次 → 通过落库', { skip }, async () => {
  const { courseId } = await seedAll()
  await seedSectionModelOnly()
  const fetch = scriptedFetch([BAD_HTML, GOOD_HTML])

  const result = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [brief()],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(result.persisted, 1)
  assert.ok(result.outcomes[0]?.ok)
  assert.equal(fetch.calls.length, 2)
  const retry = fetch.calls[1]?.body ?? ''
  assert.ok(retry.includes('fetch()'), '重试提示词带逐条问题')
  assert.match(retry, /第 \d+ 行/)
})

test('连坏两拒：两次尝试仍不过 → 该份失败、不落库、不再有第三次调用', { skip }, async () => {
  const { courseId } = await seedAll()
  await seedSectionModelOnly()
  const fetch = scriptedFetch([BAD_HTML, BAD_HTML])

  const result = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [brief()],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(fetch.calls.length, 2)
  assert.deepEqual(
    result.outcomes.map((o) => (o.ok ? 'ok' : 'fail')),
    ['fail'],
  )
  assert.match((result.outcomes[0] as { reason: string }).reason, /fetch\(\)/)
  assert.equal(result.persisted, 0)
  assert.deepEqual(await widgetsRepo.listWidgets(courseId, SECTION_ID), [])
})

test('截断 → 带精简提示重试一次', { skip }, async () => {
  const { courseId } = await seedAll()
  await seedSectionModelOnly()
  const fetch = scriptedFetch([{ content: GOOD_HTML.slice(0, 120), finish: 'length' }, GOOD_HTML])

  const result = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [brief()],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(result.persisted, 1)
  assert.equal(fetch.calls.length, 2)
  assert.ok((fetch.calls[1]?.body ?? '').includes('做小'), '截断重试带做小 + 思考从简提示')
})

test('思考超限：正文未开始思考超上限 → 提前中止 → 带思考反馈重试一次 → 通过', { skip }, async () => {
  const { courseId } = await seedAll()
  await seedSectionModelOnly()
  const runaway = '推'.repeat(ARTIFACT_THINKING_MAX_CHARS + 1)
  const fetch = scriptedFetch([{ reasoning: runaway }, GOOD_HTML])

  const result = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [brief()],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(result.persisted, 1)
  assert.equal(fetch.calls.length, 2, '思考超限中止后带反馈重试，不陪跑完整个输出预算')
  const retry = fetch.calls[1]?.body ?? ''
  assert.ok(retry.includes('思考里花了太长时间'), '重试反馈点明思考跑飞')
  assert.ok(retry.includes('做小'), '重试带篇幅收缩提示')

  const runs = await query<{ status: string; summary: string }>(
    `SELECT status, summary FROM ai_runs WHERE ref_type = 'production_section' AND ref_id = $1`,
    [ROW_ID],
  )
  assert.equal(runs.length, 2)
  const failed = runs.find((row) => row.status === 'failed')
  const succeeded = runs.find((row) => row.status === 'succeeded')
  assert.match(failed?.summary ?? '', /llm_thinking_overflow: 思考 \d+ 字符仍无正文/, '失败行留思考字符遥测')
  assert.match(succeeded?.summary ?? '', /（思考 \d+ 字符）/, '成功行记思考字符（排障不用再探针）')
})

test('连续两次思考超限 → 按不可用降级（计熔断），不判产物失败', { skip }, async () => {
  const { courseId } = await seedAll()
  await seedSectionModelOnly()
  const runaway = '推'.repeat(ARTIFACT_THINKING_MAX_CHARS + 1)
  const fetch = scriptedFetch([{ reasoning: runaway }, { reasoning: runaway }])

  const result = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [brief()],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(fetch.calls.length, 2)
  assert.deepEqual(result.outcomes, [], '思考跑飞不算产物失败——按不可用降级，不触工具拒绝熔断')
  assert.equal(result.unavailable?.code, 'llm_thinking_overflow')
  assert.match(artifactUnavailableReason('llm_thinking_overflow'), /思考/, '教师口径是人话')
  assert.equal(result.persisted, 0)
})

test('正文超 ARTIFACT_MAX_BYTES → 提前中止 → 带精简提示重试一次', { skip }, async () => {
  const { courseId } = await seedAll()
  await seedSectionModelOnly()
  const huge = `<div>${'x'.repeat(ARTIFACT_MAX_BYTES)}</div>`
  const fetch = scriptedFetch([huge, GOOD_HTML])

  const result = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [brief()],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(result.persisted, 1)
  assert.equal(fetch.calls.length, 2)
  assert.ok((fetch.calls[1]?.body ?? '').includes('做小'), '正文超限重试带做小提示')
})

test('创意模型不可用（上游 500）→ 降级 unavailable、不落库、剩余 brief 不再烧', { skip }, async () => {
  const { courseId } = await seedAll()
  await seedSectionModelOnly()
  const fetch = scriptedFetch([500])

  const result = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [brief(), brief({ key: 'second-lab', title: '第二个实验' })],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(fetch.calls.length, 1, '剩余 brief 不再烧创意模型')
  assert.deepEqual(result.outcomes, [])
  assert.equal(result.unavailable?.code, 'llm_upstream')
  assert.equal(result.persisted, 0)
})

test('未配置任何模型 → model_not_configured 同样走降级', { skip }, async () => {
  const { courseId } = await seedAll()
  const fetch = scriptedFetch([])
  const result = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [brief()],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(result.unavailable?.code, 'model_not_configured')
  assert.equal(fetch.calls.length, 0)
})

test('课程级熔断：连续 2 次不可用 → 第三节直接跳过不烧调用；成功即复位；按课程计不串门', { skip }, async () => {
  const first = await seedAll()
  await seedSectionModelOnly()
  const fetch = scriptedFetch([500, 500, 500, GOOD_HTML, 500, GOOD_HTML])
  const run = (courseId: string) =>
    generateAndPersistArtifacts({
      courseId,
      sectionId: SECTION_ID,
      sectionRowId: ROW_ID,
      briefs: [brief()],
      fetchImpl: fetch.fetchImpl,
    })

  assert.equal((await run(first.courseId)).unavailable?.code, 'llm_upstream')
  assert.equal((await run(first.courseId)).unavailable?.code, 'llm_upstream')
  const tripped = await run(first.courseId)
  assert.equal(tripped.unavailable?.code, 'breaker_open', '连续不可用后熔断：本次未发起调用')
  assert.equal(fetch.calls.length, 2, '熔断后不再烧创意调用')
  assert.match(artifactUnavailableReason('breaker_open'), /自动跳过互动实验/, '教师口径是人话')

  const second = await seedAll()
  await seedSectionModelOnly()
  assert.equal((await run(second.courseId)).unavailable?.code, 'llm_upstream', '熔断按课程计，不跨课程')
  assert.equal((await run(second.courseId)).persisted, 1)
  assert.equal((await run(second.courseId)).unavailable?.code, 'llm_upstream', '成功已复位——单次不可用不再熔断')
  assert.equal((await run(second.courseId)).persisted, 1)
  assert.equal(fetch.calls.length, 6)
})

test('预检不过不动创意模型：未知股票 / 配额超限 / 引用不真实', { skip }, async () => {
  const { courseId } = await seedAll()
  await seedSectionModelOnly()
  const fetch = scriptedFetch([GOOD_HTML, GOOD_HTML, GOOD_HTML, GOOD_HTML])

  const badStock = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [brief({ stockCodes: ['000001'] })],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(badStock.issues[0]?.code, 'artifact_stock_unknown')
  assert.equal(fetch.calls.length, 0, '预检不过不烧创意调用')

  const badCitation = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [brief({ citations: ['su_ffffffffffffffff'] })],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(badCitation.issues[0]?.code, 'citation_unknown')

  // 先落满 4 份（每节上限），第 5 个新 key 在预检即拒。
  const four = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [
      brief(),
      brief({ key: 'lab-b', title: '第二个实验' }),
      brief({ key: 'lab-c', title: '第三个实验' }),
      brief({ key: 'lab-d', title: '第四个实验' }),
    ],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(four.persisted, 4)
  assert.equal(fetch.calls.length, 4)

  const quota = await generateAndPersistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    sectionRowId: ROW_ID,
    briefs: [brief({ key: 'lab-e', title: '第五个实验' })],
    fetchImpl: fetch.fetchImpl,
  })
  assert.equal(quota.issues[0]?.code, 'artifact_quota_exceeded')
  assert.equal(fetch.calls.length, 4, '配额预检不烧创意调用')
  assert.equal((await widgetsRepo.listWidgets(courseId, SECTION_ID)).length, 4)
})
