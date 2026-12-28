import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  humanizeSectionFailure,
  rejectCodesOf,
  SECTION_TOOL_REJECTED_SUMMARY,
  teacherToolOutcomeOf,
  widgetSpec,
  type DslIssue,
} from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { validateDsl, type ValidatorDeps } from '@/server/content/textbook/validator'
import { proveAssertions, type WidgetAssertionDeps } from '@/server/content/widgets/assertions'
import { FAILURE_CORPUS, type FailureSample } from './failure-corpus'
import { formatIssues, formatWidgetIssues } from './issues'
import { buildSectionTools, SectionRunContext } from './tools'

/**
 * 失败语料回归（arch/05 §7「失败语料变测试」）：生产 13 次工具拒绝脱敏后的样本，
 * 逐层重放——同一输入仍被拒、拒绝文案仍可操作、遥测码仍归类；写侧教师口径对
 * 同一拒绝串只回短语。契约 / 工具描述 / 诊断改动后必跑。
 */

/** 本文件不连库：取消检查直接判「未取消」。 */
function dbFreeContext(): SectionRunContext {
  const ctx = new SectionRunContext({
    section: { course_id: 'c1', section_id: 'n1' } as never,
    jobId: 'j1',
  })
  ctx.cancelled = async () => false
  return ctx
}

const DSL_DEPS: ValidatorDeps = {
  figureIds: new Set(['fig_0123456789abcdef']),
  units: new Map([['su_0123456789abcdef', { assetId: 'ma_0123456789abcdef', startMs: 10_000, endMs: 60_000 }]]),
  stockCodes: new Set(['600519']),
  terms: ['趋势', '级别', '筹码分布'],
  caseWindows: new Map([['600519', { from: '2024-03-01', to: '2024-06-30' }]]),
  tradingDays: new Map([['600519', new Set(['2024-03-01', '2024-03-04'])]]),
  replayCodes: new Map(),
  labKeys: new Map(),
}

const ASSERTION_DEPS: WidgetAssertionDeps = {
  terms: ['趋势', '级别', '筹码分布'],
  units: new Map([['su_0123456789abcdef', { assetId: 'ma_0123456789abcdef', startMs: 10_000, endMs: 60_000 }]]),
  figureIds: new Set(['fig_0123456789abcdef']),
  barsByCode: new Map(),
}

/** 内部记号一律不进教师可见面（humanizeSectionFailure 之后的兜底断言）。 */
const INTERNAL_MARKER = /:::|merge="|（[a-z][a-zA-Z0-9]*）|[a-z]{2,}_[a-z]{2,}|@\d+/

function assertActionable(sample: FailureSample, rejection: string): void {
  for (const pattern of sample.mustMatch) {
    assert.match(rejection, pattern, `${sample.id} 的拒绝文案缺可操作诊断：${pattern}`)
  }
  for (const pattern of sample.mustNotMatch ?? []) {
    assert.doesNotMatch(rejection, pattern, `${sample.id} 的拒绝文案泄漏了不该出现的内容：${pattern}`)
  }
  assert.doesNotMatch(rejection, /undefined|\[object Object\]/, `${sample.id} 的拒绝文案有未展开的占位`)
}

/** 教师口径分层：同一拒绝串给教师只能是短语，挂起原因（humanize）不带内部记号。 */
function assertTeacherLayered(sample: FailureSample, rejection: string): void {
  const outcome = teacherToolOutcomeOf(`REJECTED: ${rejection}\n请按上述提示修正后重新调用 ${sample.tool}。`)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.summary, SECTION_TOOL_REJECTED_SUMMARY, `${sample.id} 的教师摘要应是短语`)
  const suspended = humanizeSectionFailure(`FATAL: ${sample.tool} 连续 3 次复检拒绝：${rejection}`)
  assert.doesNotMatch(suspended, INTERNAL_MARKER, `${sample.id} 的挂起原因仍带内部记号：${suspended}`)
}

test('语料完整性：三层都有样本，且 id 不重复', () => {
  const layers = new Set(FAILURE_CORPUS.map((sample) => sample.layer))
  assert.deepEqual([...layers].sort(), ['assertion', 'dsl', 'schema'])
  assert.equal(new Set(FAILURE_CORPUS.map((sample) => sample.id)).size, FAILURE_CORPUS.length)
})

// ---------------------------------------------------------------- 形状关：工具 schema（走真实工具入口）

for (const sample of FAILURE_CORPUS.filter((item) => item.layer === 'schema')) {
  test(`语料 ${sample.id}（schema）：${sample.tool} 仍被拒且诊断可操作`, async () => {
    const ctx = dbFreeContext()
    const tool = buildSectionTools(ctx).find((item) => item.name === sample.tool)
    assert.ok(tool, `缺工具 ${sample.tool}`)
    const result = String(await tool.invoke(sample.input))
    assert.match(result, /^REJECTED: /)
    assertActionable(sample, result)
    assertTeacherLayered(sample, result.replace(/^REJECTED: /, '').split('\n请按上述提示修正后')[0]!)
    // 遥测：形状关的码带 schema: 前缀，按工具聚合进节级快照。
    const stats = ctx.rejectStats()
    assert.equal(stats.calls, 1)
    assert.equal(stats.rejects, 1)
    assert.equal(stats.rejectRate, 1)
    const codes = Object.keys(stats.byCode)
    assert.deepEqual(codes, sample.codes.map((code) => `${sample.tool}:${code}`))
  })
}

// ---------------------------------------------------------------- 正文 DSL 语义复检

for (const sample of FAILURE_CORPUS.filter((item) => item.layer === 'dsl')) {
  test(`语料 ${sample.id}（dsl）：正文复检仍拒绝且诊断可操作`, () => {
    const markdown = String(sample.input.markdown)
    const notes: string[] = []
    const issues: DslIssue[] = validateDsl(parseDsl(markdown), DSL_DEPS, notes)
    assert.ok(issues.length > 0, `${sample.id} 应被复检拒绝`)
    const rejection = formatIssues('正文复检拒绝', issues)
    assertActionable(sample, rejection)
    assertTeacherLayered(sample, rejection)
    assert.deepEqual(rejectCodesOf(rejection), sample.codes)
  })
}

// ---------------------------------------------------------------- 课件断言证明（persistWidgets 的组串同源）

for (const sample of FAILURE_CORPUS.filter((item) => item.layer === 'assertion')) {
  test(`语料 ${sample.id}（assertion）：断言仍判不过且诊断可操作`, () => {
    const parsed = widgetSpec.safeParse(sample.input.spec)
    assert.ok(parsed.success, `${sample.id} 的 spec 应先过 v3 契约：${JSON.stringify(parsed.error?.issues)}`)
    const result = proveAssertions(parsed.data, ASSERTION_DEPS)
    assert.ok(result.issues.length > 0, `${sample.id} 应被断言证明器拒绝`)
    // 与 content/widgets/service.ts 同源组串：每条带「第 N 份课件」前缀再进 formatWidgetIssues。
    const rejection = formatWidgetIssues(
      '课件复检拒绝',
      result.issues.map((issue) => ({ ...issue, message: `第 1 份课件：${issue.message}` })),
    )
    assertActionable(sample, rejection)
    assertTeacherLayered(sample, rejection)
    assert.deepEqual(rejectCodesOf(rejection), sample.codes)
  })
}

// ---------------------------------------------------------------- 节级拒绝遥测（SectionRunContext）

test('rejectStats：调用数 / 拒绝率 / 按工具与码分布 / 自纠与未纠 / fatal 一次算清', async () => {
  const ctx = dbFreeContext()
  const figureTool = buildSectionTools(ctx).find((item) => item.name === 'write_figure_spec')!
  const stockTool = buildSectionTools(ctx).find((item) => item.name === 'write_case_stocks')!
  // 案例股：拒一次（股票代码位数）→ 修正通过（自纠）。
  assert.match(
    String(await stockTool.invoke({ product: { stocks: [{ code: '60051', name: 'x', exchange: 'SH', period: '1d', windowStart: '2024-01-01', windowEnd: '2024-01-02', events: [] }, { code: '600519', name: 'y', exchange: 'SZ', period: '1d', windowStart: '2024-01-01', windowEnd: '2024-01-02', events: [] }] } })),
    /^REJECTED: /,
  )
  const stats = ctx.rejectStats()
  assert.equal(stats.calls, 1)
  assert.deepEqual(stats.byCode, { 'write_case_stocks:schema:invalid_format': 1 })
  // 证据工具同样计入分母与拒绝（schema 不过走同一守卫）：preview_kline 不连库。
  const evidence = buildSectionTools(ctx).find((item) => item.name === 'preview_kline')!
  assert.match(String(await evidence.invoke({ generator: 'pie', seed: 42, bars: 60 })), /^REJECTED: /)
  assert.match(String(await evidence.invoke({ generator: 'uptrend', seed: 42, bars: 60 })), /^\{/)
  const midway = ctx.rejectStats()
  assert.equal(midway.calls, 3)
  assert.equal(midway.rejects, 2)
  assert.equal(midway.rejectRate, Math.round((2 / 3) * 10_000) / 10_000)
  assert.deepEqual(midway.byTool, { write_case_stocks: 1, preview_kline: 1 })
  // 同工具三连拒 → FATAL：拒过未纠的工具留在 unrecovered，fatal 置位。
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const out = String(await figureTool.invoke({ product: { figures: [{ kind: 'diagram', template: 'cmp', caption: 'x', params: {} }] } }))
    assert.match(out, attempt < 2 ? /^REJECTED: / : /^FATAL: /)
  }
  const final = ctx.rejectStats()
  assert.equal(final.calls, 6)
  assert.equal(final.rejects, 5)
  assert.equal(final.byTool.write_figure_spec, 3)
  assert.deepEqual(final.unrecovered, ['write_case_stocks', 'preview_kline', 'write_figure_spec'])
  assert.equal(final.recovered, 0)
  assert.equal(final.fatal, true)
})

test('rejectStats：拒后同对话重交通过记一次自纠（recovered），连续计数清零从头数', async () => {
  const ctx = dbFreeContext()
  const stockTool = buildSectionTools(ctx).find((item) => item.name === 'write_case_stocks')!
  assert.match(
    String(await stockTool.invoke({ product: { stocks: [{ code: '60051', name: 'x', exchange: 'SH', period: '1d', windowStart: '2024-01-01', windowEnd: '2024-01-02', events: [] }, { code: '600519', name: 'y', exchange: 'SZ', period: '1d', windowStart: '2024-01-01', windowEnd: '2024-01-02', events: [] }] } })),
    /^REJECTED: /,
  )
  const stats = ctx.rejectStats()
  assert.equal(stats.recovered, 0)
  assert.deepEqual(stats.unrecovered, ['write_case_stocks'])
  assert.deepEqual(stats.byCode, { 'write_case_stocks:schema:invalid_format': 1 })
  // 修正后重交：股票数不足 2 仍会被拒，但拒绝码从 invalid_format 变 too_small——证明连续计数仍在走。
  assert.match(
    String(await stockTool.invoke({ product: { stocks: [{ code: '600519', name: 'x', exchange: 'SH', period: '1d', windowStart: '2024-01-01', windowEnd: '2024-01-02', events: [] }] } })),
    /^REJECTED: /,
  )
  assert.equal(ctx.rejectStats().byCode['write_case_stocks:schema:too_small'], 1)
  // 通过真实校验需要连库（persistCaseStocks）；这里以 accept() 直接验证自纠口径。
  ctx.accept('write_case_stocks')
  assert.equal(ctx.rejectStats().recovered, 1)
  assert.deepEqual(ctx.rejectStats().unrecovered, [])
  // 拒→过→再拒：收口时仍是「拒后未通过」，自纠计数不重复加。
  assert.match(
    String(await stockTool.invoke({ product: { stocks: [{ code: '600519', name: 'x', exchange: 'SH', period: '1d', windowStart: '2024-01-01', windowEnd: '2024-01-02', events: [] }] } })),
    /^REJECTED: /,
  )
  assert.deepEqual(ctx.rejectStats().unrecovered, ['write_case_stocks'])
  assert.equal(ctx.rejectStats().recovered, 1)
  assert.equal(ctx.rejectStats().rejects, 3)
})
