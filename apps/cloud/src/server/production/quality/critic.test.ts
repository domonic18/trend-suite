import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { createModelEntry, updateTaskBinding } from '@/server/models/service'
import { LlmError } from '@/server/llm/errors'
import {
  QualityCriticError,
  collectSpecUnitRefs,
  parseCriticOutput,
  qualityOf,
  renderBody,
  renderFigures,
  renderPoints,
  renderWidgets,
  runQualityCritic,
  widgetSummaryOf,
  type QualitySnapshot,
} from './critic'
import { RUBRIC_VERSION } from './rubric'

/**
 * 质量复核员（arch/05 §7.1）：纯文本流式调用 + 本地 zod 解析；坏输出 / 思考跑飞都带反馈
 * 重试一次，仍坏抛 QualityCriticError（调用方按「复核员出错」记录，绝不挂节）。槽位
 * rubric_review 未绑定时回落节制作 Agent 的绑定——与创意槽位同一口径。
 * 流式是硬要求：非流式调用等全部思考结束才回头部，撞 undici 全局 fetch 默认
 * headersTimeout 300s 就 llm_network（2026-12-28 试点实案 300.24s）。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')

before(async () => {
  if (url) await resetTestDatabase()
})

after(async () => {
  if (url) await resetTestDatabase()
})

const SECTION_BASE = 'https://section.example.com'
const CRITIC_BASE = 'https://critic.example.com'

const GOOD_OUTPUT = JSON.stringify({
  scores: { prose: 4, teaching: 3, figures: 4, interactives: 3, grounding: 5, presentation: 4 },
  issues: [{ dimension: 'prose', location: 'L12', problem: '口语碎片', suggestion: '改成完整陈述句' }],
})

const snapshot: QualitySnapshot = {
  courseTitle: '趋势理论入门',
  goal: '建立趋势的基本判断框架',
  sectionTitle: '1. 趋势的定义',
  format: 'dsl',
  design: '无',
  units: [
    {
      id: 'su_abc',
      startMs: 20_000,
      endMs: 65_000,
      teachingPoints: ['高点低点依次抬升为多头'],
      excerpt: '讲师在周线图上逐笔画出趋势线。',
    },
  ],
  body: '# 1. 趋势的定义\n\n趋势是价格运行的方向。',
  figures: [{ id: 'fig_1', kind: 'keyframe', caption: '高低点依次抬升', template: null, prompt: null, params: null, unitId: 'su_abc', sec: 30, referenced: true }],
  widgets: [{ type: 'interactive-artifact', code: 'lab-1', title: '仓位实验', summary: '拖动滑块看回撤', unitIds: [] }],
  stocks: [{ code: '600036', name: '招商银行', period: '1w', windowStart: '2023-01-01', windowEnd: '2023-12-31' }],
}

type Step = string | { reasoning?: string; content?: string }

/** 复核员走流式（runLlmTextStream）：字符串 / 对象步进回 SSE 帧（思考帧在前、正文拆两片喂解析器）。 */
function scriptedFetch(steps: Step[]) {
  const calls: { url: string; body: string }[] = []
  const fetchImpl = async (reqUrl: string, init: RequestInit) => {
    calls.push({ url: reqUrl, body: String(init.body) })
    const step = steps.shift()
    if (step === undefined) throw new Error('脚本耗尽：出现未预期的模型调用')
    const content = typeof step === 'string' ? step : step.content
    const frames: unknown[] = []
    if (typeof step !== 'string' && step.reasoning !== undefined) frames.push({ choices: [{ delta: { reasoning_content: step.reasoning } }] })
    if (content !== undefined) {
      const mid = Math.ceil(content.length / 2)
      frames.push({ choices: [{ delta: { content: content.slice(0, mid) } }] })
      frames.push({ choices: [{ delta: { content: content.slice(mid) } }] })
    }
    frames.push({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } })
    const body = frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n'
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  return { calls, fetchImpl }
}

async function seedModel(name: string, baseUrl: string): Promise<string> {
  const entry = await createModelEntry({
    name,
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'openai',
    model: 'test-model',
    baseUrl,
    apiKey: 'sk-test-key',
  })
  return entry.id
}

// ---------------------------------------------------------------- 纯单元：解析与渲染

test('解析：围栏包裹 / 前后带解释文字 / 分数为字符串 都能容错', () => {
  const fenced = parseCriticOutput(`好的，复核结果如下：\n\`\`\`json\n${GOOD_OUTPUT}\n\`\`\`\n以上。`)
  assert.equal(fenced.ok, true)
  if (!fenced.ok) return
  assert.deepEqual(fenced.value.scores, { prose: 4, teaching: 3, figures: 4, interactives: 3, grounding: 5, presentation: 4 })
  assert.equal(fenced.value.issues.length, 1)
})

test('解析：分数越界 / 缺维 / 不是 JSON → ok:false 带 reason', () => {
  assert.equal(parseCriticOutput(JSON.stringify({ scores: { prose: 6, teaching: 3, figures: 3, interactives: 3, grounding: 3, presentation: 3 }, issues: [] })).ok, false)
  assert.equal(parseCriticOutput(JSON.stringify({ scores: { prose: 4, teaching: 3, figures: 3, interactives: 3, grounding: 3 }, issues: [] })).ok, false, '缺 presentation 维')
  assert.equal(parseCriticOutput('这不是 JSON').ok, false)
  const bad = parseCriticOutput('{"scores":')
  assert.equal(bad.ok, false)
  if (!bad.ok) assert.ok(bad.reason.length > 0)
})

test('qualityOf：按量表判达标，缺省字段补齐，issues 截到 8 条', () => {
  const parsed = parseCriticOutput(
    JSON.stringify({
      scores: { prose: 4, teaching: 4, figures: 4, interactives: 4, grounding: 4, presentation: 4 },
      issues: Array.from({ length: 10 }, () => ({ dimension: 'teaching', problem: '停在罗列' })),
    }),
  )
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  const quality = qualityOf(parsed.value, 'Test/test-model')
  assert.equal(quality.rubricVersion, RUBRIC_VERSION)
  assert.equal(quality.model, 'Test/test-model')
  assert.equal(quality.mean, 4)
  assert.equal(quality.passed, true)
  assert.equal(quality.flagged, false)
  assert.equal(quality.reviseRounds, 0)
  assert.equal(quality.issues.length, 8)
  assert.equal(quality.issues[0]?.location, '（未指明位置）')
  assert.equal(quality.issues[0]?.suggestion, '（未给建议）')
  assert.ok(quality.judgedAt.endsWith('Z'))
})

test('渲染：正文每行带 L 行号；互动实验摘要剥标签；孤儿图带未引用标记', () => {
  const body = renderBody('# 标题\n\n正文')
  assert.equal(body, 'L1: # 标题\nL2: \nL3: 正文')
  const summary = widgetSummaryOf('interactive-artifact', {
    title: '仓位实验',
    html: '<style>.a{}</style><div>拖动<b>滑块</b>看回撤</div><script>run()</script>',
  })
  assert.equal(summary.title, '仓位实验')
  assert.equal(summary.summary, '拖动 滑块 看回撤')
  const plain = widgetSummaryOf('choice-quiz', { question: 'Q', citations: ['su_0123456789abcdef'] })
  assert.equal(plain.title, null)
  assert.ok(!plain.summary.includes('citations'))
  assert.deepEqual(plain.unitIds, ['su_0123456789abcdef'], '引用单元单独带出，正文摘要里不重复')
  const figures = renderFigures([
    { ...snapshot.figures[0]!, referenced: false },
    { ...snapshot.figures[0]!, id: 'fig_2', referenced: true },
  ])
  assert.ok(figures.includes('- [fig_1]') && figures.includes('【未被正文/课件引用】'))
  assert.ok(figures.includes('- [fig_2]') && !figures.split('- [fig_2]')[1]!.includes('未被正文'))
})

test('渲染：有教学要点的单元也带转写摘录（要点是概括，年份 / 原话只在转写里）；课件摘要带引用单元', () => {
  const points = renderPoints(snapshot.units)
  assert.ok(points.includes('- 高点低点依次抬升为多头'))
  assert.ok(points.includes('（转写摘录）讲师在周线图上逐笔画出趋势线。'), '有要点也不能隐藏摘录')
  assert.equal(renderPoints([]), '（无引用素材）')

  const widgets = renderWidgets([
    { type: 'bar-replay-decision', code: '000661', title: null, summary: '{"question":"Q"}', unitIds: ['su_0123456789abcdef'] },
    { type: 'interactive-artifact', code: null, title: '仓位实验', summary: '拖动滑块看回撤', unitIds: [] },
  ])
  assert.ok(widgets.includes('- [000661] type=bar-replay-decision\n  引用素材：su_0123456789abcdef'))
  assert.ok(!widgets.split('- [-]')[1]!.includes('引用素材'), '没有引用单元不渲染该行')
})

test('spec 深度遍历：citations、annotations[].unitId、decisions[].unitId 里的单元 id 都认，重复去重、不认字段名', () => {
  const refs = collectSpecUnitRefs({
    specVersion: 1,
    citations: ['su_aaaaaaaaaaaaaaaa', 'su_bbbbbbbbbbbbbbbb'],
    annotations: [{ unitId: 'su_aaaaaaaaaaaaaaaa', atMs: 1_000 }],
    decisions: [{ unitId: 'su_cccccccccccccccc', options: [{ label: '买' }] }],
    extra: { nested: ['su_not_an_id', 42, null, { deep: 'su_dddddddddddddddd' }] },
  })
  assert.deepEqual(refs, ['su_aaaaaaaaaaaaaaaa', 'su_bbbbbbbbbbbbbbbb', 'su_aaaaaaaaaaaaaaaa', 'su_cccccccccccccccc', 'su_dddddddddddddddd'])
  assert.deepEqual(collectSpecUnitRefs('su_0123456789abcdef'), ['su_0123456789abcdef'])
  assert.deepEqual(collectSpecUnitRefs(null), [])
})

// ---------------------------------------------------------------- 集成：模型调用

test('复核：正常输出 → 六维分数落 SectionQuality；调用记 ai_runs（rubric_review + quality 阶段）', { skip }, async () => {
  const sectionModelId = await seedModel('节制作占位模型', SECTION_BASE)
  await updateTaskBinding({ task: 'content.section_agent', primaryModelId: sectionModelId, backupModelId: null })
  const { calls, fetchImpl } = scriptedFetch([GOOD_OUTPUT])

  const quality = await runQualityCritic({ snapshot, refId: 'sec_quality_ok', fetchImpl })

  assert.equal(calls.length, 1)
  assert.ok(calls[0]?.url.startsWith(SECTION_BASE), 'rubric_review 未绑定 → 回落节模型')
  const body = JSON.parse(calls[0]!.body) as {
    stream?: boolean
    messages: { role: string; content: string }[]
    max_tokens: number
    thinking?: unknown
    temperature?: number
  }
  assert.equal(body.stream, true, '复核走流式——非流式等全部思考结束才回头部，撞 undici headersTimeout 300s 即 llm_network')
  assert.ok(body.max_tokens >= 32_000, '输出上限要容纳真实节的自然思考量（实测 ~18.7k）：16k 档生产 13 次全部烧满即 llm_truncated')
  assert.equal(body.thinking, undefined, 'MiniMax-M4 无视 budget_tokens、拒绝 disabled（400/2013）——不发 thinking 参数，思考量靠 user 尾部的思考纪律收口')
  assert.equal(body.temperature, 0, '打分要稳定：temperature 0（MiniMax 思考模式下实测接受）')
  const system = body.messages.find((m) => m.role === 'system')?.content ?? ''
  const user = body.messages.find((m) => m.role === 'user')?.content ?? ''
  assert.ok(system.includes('六维量表'))
  assert.ok(!system.includes('思考纪律'), '纪律不在 system（末尾约束力弱——探针与试点实案）')
  assert.ok(user.trimEnd().endsWith('思考不超过 300 字。'), '思考纪律置尾：推理模型思考与正文共用输出上限，没有纪律就烧满截断')
  assert.equal(user.split('思考纪律').length - 1, 1, '纪律只出现一处')
  assert.ok(system.includes('interactives'))
  assert.ok(system.includes('presentation'), '第 6 维：富内容呈现（harness 打薄后由量表软门禁承接）')
  assert.ok(user.includes('趋势理论入门'))
  assert.ok(user.includes('L1: # 1. 趋势的定义'))
  assert.ok(user.includes('高点低点依次抬升为多头'))
  assert.ok(user.includes('（转写摘录）讲师在周线图上逐笔画出趋势线。'), '有要点的单元也带转写原话')
  assert.ok(user.includes('本节引用的素材单元'), '快照头行说明依据面是引用并集')
  assert.ok(user.includes('0:20~1:05'), '单元时间段按分秒渲染')
  assert.ok(user.includes('招商银行'))
  assert.ok(!user.includes('<style>'), '互动实验 HTML 不进提示词')

  assert.equal(quality.rubricVersion, RUBRIC_VERSION)
  assert.equal(quality.model, 'Test/test-model')
  assert.deepEqual(quality.scores, { prose: 4, teaching: 3, figures: 4, interactives: 3, grounding: 5, presentation: 4 })
  assert.equal(quality.mean, 3.8)
  assert.equal(quality.passed, true)
  assert.equal(quality.flagged, false)
  assert.equal(quality.reviseRounds, 0)
  assert.equal(quality.issues[0]?.location, 'L12')

  const runs = await query<{ task_key: string; ref_type: string; ref_id: string; summary: string }>(
    `SELECT task_key, ref_type, ref_id, summary FROM ai_runs WHERE ref_id = 'sec_quality_ok'`,
  )
  assert.equal(runs.length, 1)
  assert.equal(runs[0]?.task_key, 'rubric_review')
  assert.equal(runs[0]?.ref_type, 'production_section')
  assert.ok(runs[0]?.summary.startsWith('quality: '))
})

test('复核：槽位 rubric_review 绑定独立评委时优先用它', { skip }, async () => {
  const sectionModelId = await seedModel('节制作占位模型', SECTION_BASE)
  const criticModelId = await seedModel('独立评委模型', CRITIC_BASE)
  await updateTaskBinding({ task: 'content.section_agent', primaryModelId: sectionModelId, backupModelId: null })
  await updateTaskBinding({ task: 'rubric_review', primaryModelId: criticModelId, backupModelId: null })
  const { calls, fetchImpl } = scriptedFetch([GOOD_OUTPUT])

  const quality = await runQualityCritic({ snapshot, refId: 'sec_quality_slot', fetchImpl })
  assert.equal(calls.length, 1)
  assert.ok(calls[0]?.url.startsWith(CRITIC_BASE))
  assert.equal(quality.model, 'Test/test-model')
  await query(`DELETE FROM ai_task_bindings WHERE task = 'rubric_review'`)
})

test('复核：坏 JSON 带反馈重试一次，第二次可解析则通过', { skip }, async () => {
  const sectionModelId = await seedModel('节制作占位模型', SECTION_BASE)
  await updateTaskBinding({ task: 'content.section_agent', primaryModelId: sectionModelId, backupModelId: null })
  const { calls, fetchImpl } = scriptedFetch(['我觉得这一节还不错。', GOOD_OUTPUT])

  const quality = await runQualityCritic({ snapshot, refId: 'sec_quality_retry', fetchImpl })
  assert.equal(calls.length, 2)
  const retryBody = JSON.parse(calls[1]!.body) as { messages: { role: string; content: string }[] }
  const retryUser = retryBody.messages.filter((m) => m.role === 'user').at(-1)?.content ?? ''
  assert.ok(retryUser.includes('上一次输出无法解析'))
  assert.ok(retryUser.includes('L1: # 1. 趋势的定义'), '重试保留原始快照')
  assert.ok(retryUser.trimEnd().endsWith('思考不超过 300 字。'), '重试块之后思考纪律仍在尾部')
  assert.equal(quality.passed, true)

  const runs = await query<{ n: string }>(`SELECT COUNT(*)::int AS n FROM ai_runs WHERE ref_id = 'sec_quality_retry'`)
  assert.equal(Number(runs[0]?.n), 2, '两次调用都入账本')
})

test('复核：思考跑飞（流式守卫 llm_thinking_overflow 提前中止）→ 带反馈重试一次，第二次正常输出则通过', { skip }, async () => {
  const sectionModelId = await seedModel('节制作占位模型', SECTION_BASE)
  await updateTaskBinding({ task: 'content.section_agent', primaryModelId: sectionModelId, backupModelId: null })
  const { calls, fetchImpl } = scriptedFetch([{ reasoning: '思'.repeat(72_001) }, GOOD_OUTPUT])

  const quality = await runQualityCritic({ snapshot, refId: 'sec_quality_thinking', fetchImpl })

  assert.equal(calls.length, 2)
  const retryBody = JSON.parse(calls[1]!.body) as { messages: { role: string; content: string }[] }
  const retryUser = retryBody.messages.filter((m) => m.role === 'user').at(-1)?.content ?? ''
  assert.ok(retryUser.includes('在思考里花了太长时间'), '重试块点明上一轮是思考跑飞，不是坏 JSON')
  assert.ok(!retryUser.includes('上一次输出无法解析'))
  assert.ok(retryUser.trimEnd().endsWith('思考不超过 300 字。'), '纪律仍在尾部')
  assert.equal(quality.passed, true)
})

test('复核：思考两次都跑飞 → 抛 llm_thinking_overflow（调用方按复核员出错记录），不发第三次', { skip }, async () => {
  const sectionModelId = await seedModel('节制作占位模型', SECTION_BASE)
  await updateTaskBinding({ task: 'content.section_agent', primaryModelId: sectionModelId, backupModelId: null })
  const { calls, fetchImpl } = scriptedFetch([{ reasoning: '思'.repeat(72_001) }, { reasoning: '考'.repeat(72_001) }])

  await assert.rejects(
    () => runQualityCritic({ snapshot, refId: 'sec_quality_thinking_x2', fetchImpl }),
    (err: unknown) => err instanceof LlmError && err.code === 'llm_thinking_overflow',
  )
  assert.equal(calls.length, 2)
})

test('复核：两次都无法解析 → 抛 QualityCriticError，不再有第三次调用', { skip }, async () => {
  const sectionModelId = await seedModel('节制作占位模型', SECTION_BASE)
  await updateTaskBinding({ task: 'content.section_agent', primaryModelId: sectionModelId, backupModelId: null })
  const { calls, fetchImpl } = scriptedFetch(['不是 JSON', '{"scores":'])

  await assert.rejects(
    () => runQualityCritic({ snapshot, refId: 'sec_quality_bad', fetchImpl }),
    (err: unknown) => err instanceof QualityCriticError && err.message.includes('两次都无法解析'),
  )
  assert.equal(calls.length, 2)
})

test('复核：模型未配置（LlmError）原样抛出，调用方按复核员出错处理', { skip }, async () => {
  await query(`DELETE FROM ai_task_bindings`)
  await query(`UPDATE ai_models SET status = 'disabled'`)
  const { calls, fetchImpl } = scriptedFetch([GOOD_OUTPUT])

  await assert.rejects(
    () => runQualityCritic({ snapshot, refId: 'sec_quality_unbound', fetchImpl }),
    (err: unknown) => err instanceof LlmError && err.code === 'model_not_configured',
  )
  assert.equal(calls.length, 0, '未配置模型不该发出请求')
})
