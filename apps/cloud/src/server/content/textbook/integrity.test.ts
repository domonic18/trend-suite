import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import * as productionRepo from '@/server/production/repo'
import { replaceCaseStocks, upsertBars } from '@/server/content/quotes/repo'
import * as widgetsRepo from '@/server/content/widgets/repo'
import { parseDsl } from '@trend-suite/dsl'
import { persistFigures, type FigureSpec } from './figures-service'
import * as repo from './repo'
import { loadValidatorBundle } from './validator-deps'
import {
  checkCourseIntegrity,
  checkSectionIntegrity,
  contentFingerprintOf,
  gateOfIssue,
  gatesOfIssues,
  type FingerprintInput,
} from './integrity'
import type { ValidatorDeps } from './validator'

/**
 * 内容完整性一份实现三处共用（arch/05 §12）：门禁归组、课件断言证明检查、
 * 课程就绪度（只看已生产节）、内容指纹两模式（措辞 / 换图不惊动 structural）。
 */

const UNIT_ID = 'su_0123456789abcdef'
const FIGURE_ID = 'fig_0123456789abcdef'

const REPLAY_SPEC = {
  type: 'bar-replay-decision',
  specVersion: 1,
  citations: [UNIT_ID],
  code: '600519',
  window: { from: '2023-01-01', to: '2023-12-31' },
  period: '1w',
  annotations: [
    { unitId: UNIT_ID, atMs: 30000, kind: 'structure', d: '2023-06-02', label: '周线级别抬升的高点' },
  ],
  decisions: [
    {
      atDate: '2023-05-05',
      question: '趋势是延续还是反转？',
      options: [{ label: '延续' }, { label: '反转' }],
      correct: '延续',
      revealText: '后市重心继续上移，趋势被验证。',
      unitId: UNIT_ID,
      atMs: 30000,
    },
  ],
  assertions: {
    answerUnique: true,
    decisionPointsGrounded: true,
    revealMonotonic: true,
    annotationTermsGrounded: true,
  },
}

const NO_DEPS: ValidatorDeps = {
  figureIds: new Set(),
  units: new Map(),
  stockCodes: new Set(),
  terms: [],
  caseWindows: new Map(),
  tradingDays: new Map(),
  replayCodes: new Map(),
  labKeys: new Map(),
}

function widgetRow(spec: Record<string, unknown>, id = 'wid_0123456789abcdef') {
  return {
    id,
    course_id: 'crs_0123456789abcdef',
    section_id: '1-1',
    type: 'bar-replay-decision' as const,
    code: '600519',
    spec_version: 1,
    version: 1,
    spec,
    created_at: new Date(0),
    updated_at: new Date(0),
  }
}

function proof(widgetId: string, assertion: string, status: 'pass' | 'fail' = 'pass') {
  return { widget_id: widgetId, assertion, status, params: {}, detail: '', proven_at: new Date(0) }
}

// ---------------------------------------------------------------- 纯函数

test('gateOfIssue：五门前缀归组，配额 / 锚引用等归 other', () => {
  assert.equal(gateOfIssue('figure_ref_unknown'), 'figure_unresolved')
  assert.equal(gateOfIssue('figure_not_grounded'), 'figure_unresolved')
  assert.equal(gateOfIssue('keyframe_quota_exceeded'), 'other')
  assert.equal(gateOfIssue('clip_not_grounded'), 'clip_invalid')
  assert.equal(gateOfIssue('annotation_date_not_trading_day'), 'annotation_unresolved')
  assert.equal(gateOfIssue('replay_widget_ambiguous'), 'replay_unproven')
  assert.equal(gateOfIssue('widget_unproven'), 'widget_unproven')
  assert.equal(gateOfIssue('body_missing'), 'other')
  assert.equal(gateOfIssue('unit_anchor_unknown'), 'other')
})

test('gatesOfIssues：固定六门顺序，空清单全 ok', () => {
  const gates = gatesOfIssues([])
  assert.deepEqual(
    gates.map((gate) => gate.gate),
    ['figure_unresolved', 'widget_unproven', 'clip_invalid', 'annotation_unresolved', 'replay_unproven', 'other'],
  )
  assert.ok(gates.every((gate) => gate.ok))
  const withIssue = gatesOfIssues([
    { code: 'figure_ref_unknown', line: 3, message: 'x' },
    { code: 'stock_not_in_list', line: 4, message: 'y' },
  ])
  assert.deepEqual(
    withIssue.filter((gate) => !gate.ok).map((gate) => gate.gate),
    ['figure_unresolved', 'other'],
  )
})

test('checkSectionIntegrity：声明的断言缺 pass 行 → widget_unproven（附 widgetIds）；齐全则过', () => {
  const ast = parseDsl('正文。', 2)
  const widget = widgetRow(REPLAY_SPEC)
  const unproven = checkSectionIntegrity({ ast, deps: NO_DEPS, widgets: [widget], validations: [], figures: [] })
  assert.equal(unproven.length, 1)
  assert.equal(unproven[0]?.code, 'widget_unproven')
  assert.deepEqual(unproven[0]?.widgetIds, [widget.id])
  assert.match(unproven[0]?.message ?? '', /answerUnique/)

  const failed = checkSectionIntegrity({
    ast,
    deps: NO_DEPS,
    widgets: [widget],
    validations: [proof(widget.id, 'answerUnique', 'fail')],
    figures: [],
  })
  assert.equal(failed.length, 1)

  const passed = checkSectionIntegrity({
    ast,
    deps: NO_DEPS,
    widgets: [widget],
    validations: Object.keys(REPLAY_SPEC.assertions).map((name) => proof(widget.id, name)),
    figures: [],
  })
  assert.deepEqual(passed, [])
})

test('checkSectionIntegrity：必需要断言未声明也计入；spec 不合契约形状按未证明处理', () => {
  const ast = parseDsl('正文。', 2)
  const partial = widgetRow({ ...REPLAY_SPEC, assertions: { answerUnique: true } })
  const missing = checkSectionIntegrity({ ast, deps: NO_DEPS, widgets: [partial], validations: [], figures: [] })
  assert.match(missing[0]?.message ?? '', /decisionPointsGrounded、revealMonotonic、annotationTermsGrounded/)

  const broken = widgetRow({ type: 'bar-replay-decision' })
  const issues = checkSectionIntegrity({ ast, deps: NO_DEPS, widgets: [broken], validations: [], figures: [] })
  assert.equal(issues[0]?.code, 'widget_unproven')
  assert.match(issues[0]?.message ?? '', /不符合契约形状/)
})

test('checkSectionIntegrity：validateDsl 的问题原样带出（术语建议并入文案）', () => {
  const ast = parseDsl(':::figure figureId=fig_ghost caption="幽灵图"\n:::', 2)
  const issues = checkSectionIntegrity({ ast, deps: NO_DEPS, widgets: [], validations: [], figures: [] })
  assert.equal(issues[0]?.code, 'figure_ref_unknown')
  assert.equal(issues[0]?.line, 1)
})

test('checkSectionIntegrity：图示投影到学员视图缺媒体 → figure_unrenderable（归 figure_unresolved 门）', () => {
  const ast = parseDsl('正文。', 2)
  const broken = [
    figureRow({ kind: 'keyframe', caption: '缺帧关键帧', asset_id: 'ast_1', frame_id: null, template: null, params: null }),
    figureRow({ id: 'fig_1111111111111111', kind: 'generated', caption: '缺文件装饰图', path: null }),
    figureRow({ id: 'fig_2222222222222222', kind: 'diagram', caption: '缺 svg 示意图', svg: null }),
  ]
  const issues = checkSectionIntegrity({ ast, deps: NO_DEPS, widgets: [], validations: [], figures: broken })
  assert.deepEqual(
    issues.map((issue) => issue.code),
    ['figure_unrenderable', 'figure_unrenderable', 'figure_unrenderable'],
  )
  assert.equal(gateOfIssue(issues[0]!.code), 'figure_unresolved')
  assert.match(issues[0]!.message, /缺帧关键帧/)

  const valid = [
    figureRow({ kind: 'keyframe', caption: '有帧', asset_id: 'ast_1', frame_id: 'frm_1', template: null, params: null }),
    figureRow({ id: 'fig_3333333333333333', kind: 'generated', caption: '有文件', path: 'figures/x/gen.jpg' }),
    figureRow({ id: 'fig_4444444444444444', kind: 'diagram', caption: '有 svg', svg: '<svg></svg>' }),
  ]
  assert.deepEqual(
    checkSectionIntegrity({ ast, deps: NO_DEPS, widgets: [], validations: [], figures: valid }),
    [],
  )
})

// ---------------------------------------------------------------- 内容指纹

const AT = new Date(0)

function sectionRow(patch: Partial<repo.SectionContentRow> = {}): repo.SectionContentRow {
  return {
    id: 'sec_0123456789abcdef',
    course_id: 'crs_0123456789abcdef',
    section_id: '1-1',
    title: '趋势的定义',
    sort_order: 1,
    status: 'complete',
    dsl_version: 2,
    body: ['# 趋势的定义', '', '见 [[unit:su_0123456789abcdef|原片 02:14]]。', '', ':::figure figureId=fig_0123456789abcdef caption="示意"', ':::'].join('\n'),
    body_status: 'draft',
    body_format: 'dsl',
    deck_html: null,
    deck_text: null,
    deck_kit_version: null,
    deck_meta: {},
    placeholder: {},
    ...patch,
  }
}

function figureRow(patch: Partial<repo.FigureRow> = {}): repo.FigureRow {
  return {
    id: FIGURE_ID,
    course_id: 'crs_0123456789abcdef',
    section_id: '1-1',
    kind: 'diagram',
    caption: '示意',
    unit_id: null,
    asset_id: null,
    sec: null,
    template: 'chip-contrast',
    params: { title: 'A' },
    prompt: null,
    image_model_id: null,
    path: null,
    frame_id: null,
    svg: null,
    created_at: AT,
    updated_at: AT,
    ...patch,
  }
}

function baseInput(patch: Partial<FingerprintInput> = {}): FingerprintInput {
  return {
    sections: [sectionRow()],
    figures: [figureRow(), figureRow({ id: 'fig_ffffffffffffffff', kind: 'keyframe', caption: '关键帧', template: null, params: null, frame_id: 'frm_0123456789abcdef' })],
    widgets: [widgetRow(REPLAY_SPEC)],
    stocks: [],
    ...patch,
  }
}

test('内容指纹：措辞改 full 变、structural 不变；换图（正文 figureId 换成另一张）structural 不变', () => {
  const base = baseInput()
  const reworded = baseInput({
    sections: [sectionRow({ body: sectionRow().body?.replace('# 趋势的定义', '# 什么是趋势').replace('见 ', '参见 ') ?? null })],
  })
  assert.notEqual(contentFingerprintOf(reworded, 'full'), contentFingerprintOf(base, 'full'))
  assert.equal(contentFingerprintOf(reworded, 'structural'), contentFingerprintOf(base, 'structural'))

  const swapped = baseInput({
    sections: [sectionRow({ body: sectionRow().body?.replace(FIGURE_ID, 'fig_ffffffffffffffff') ?? null })],
  })
  assert.notEqual(contentFingerprintOf(swapped, 'full'), contentFingerprintOf(base, 'full'))
  assert.equal(contentFingerprintOf(swapped, 'structural'), contentFingerprintOf(base, 'structural'))

  // 图示清单本身变了（增删图）仍是结构性变化
  const dropped = baseInput({ figures: [figureRow()] })
  assert.notEqual(contentFingerprintOf(dropped, 'structural'), contentFingerprintOf(base, 'structural'))
})

test('内容指纹：删锚 / 改带锚段数字 / 课件断言变 → structural 与 full 都变', () => {
  const base = baseInput()
  const noAnchor = baseInput({
    sections: [sectionRow({ body: sectionRow().body?.replace(' [[unit:su_0123456789abcdef|原片 02:14]]', '') ?? null })],
  })
  assert.notEqual(contentFingerprintOf(noAnchor, 'structural'), contentFingerprintOf(base, 'structural'))

  const renumbered = baseInput({
    sections: [sectionRow({ body: sectionRow().body?.replace('原片 02:14', '原片 02:15') ?? null })],
  })
  assert.notEqual(contentFingerprintOf(renumbered, 'structural'), contentFingerprintOf(base, 'structural'))

  const asserted = baseInput({ widgets: [widgetRow({ ...REPLAY_SPEC, assertions: { answerUnique: true } })] })
  assert.notEqual(contentFingerprintOf(asserted, 'structural'), contentFingerprintOf(base, 'structural'))
  assert.equal(contentFingerprintOf(asserted, 'full'), contentFingerprintOf(asserted, 'full'))
})

test('内容指纹：同一输入两模式各自稳定，均为 64 位十六进制', () => {
  const input = baseInput()
  for (const mode of ['full', 'structural'] as const) {
    const value = contentFingerprintOf(input, mode)
    assert.match(value, /^[0-9a-f]{64}$/)
    assert.equal(contentFingerprintOf(input, mode), value)
  }
})

// ---------------------------------------------------------------- DB：课程就绪度

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'
process.env.MEDIA_UPLOAD_SECRET = process.env.MEDIA_UPLOAD_SECRET ?? 'test-media-secret-0123456789abcdef'

async function seedCourse(name: string): Promise<{ courseId: string; unitId: string }> {
  const username = `rdy-${randomBytes(4).toString('hex')}`
  const teacher = await createAccount({ username, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(teacher.id, name)
  const assetId = `med_${createHash('sha256').update(course.id).digest('hex').slice(0, 16)}`
  const unitId = UNIT_ID
  await query(
    `INSERT INTO media_assets (id, course_id, original_name, source_path, status, duration_s)
     VALUES ($1, $2, 'seed.mp4', 'sources/nowhere/source', 'ready', 60)`,
    [assetId, course.id],
  )
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, visual_desc, extra, chunk_index)
     VALUES ($1, $2, $3, 20000, 50000, '讲师手绘趋势线。', '讲师手绘趋势线', '{}', 0)`,
    [unitId, course.id, assetId],
  )
  return { courseId: course.id, unitId }
}

async function seedSection(
  courseId: string,
  sectionId: string,
  order: number,
  body: string,
  status: 'pending' | 'complete',
) {
  await productionRepo.seedProduction(courseId, [{ sectionId, title: `节 ${sectionId}`, order }])
  await repo.saveSectionBody({ courseId, sectionId, dslVersion: 2, body })
  if (status === 'complete') {
    await query(`UPDATE sections SET status = 'complete' WHERE course_id = $1 AND section_id = $2`, [
      courseId,
      sectionId,
    ])
  }
}

test('loadValidatorBundle：与 recheckSectionDraft 抽出前同结论（图示集 / 案例股窗口与交易日 / 回放 code 计数）', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('依赖课')
  const sectionId = '1-1'
  await persistFigures({
    courseId,
    sectionId,
    specs: [
      {
        kind: 'diagram',
        caption: '筹码对比',
        template: 'chip-contrast',
        params: { title: '密集 vs 发散', leftLabel: '密集', rightLabel: '发散', leftCount: 12, rightCount: 6 },
      },
    ] as FigureSpec[],
  })
  await replaceCaseStocks(courseId, sectionId, [
    { code: '600519', name: '贵州茅台', exchange: 'SH', period: '1d', windowStart: '2024-03-01', windowEnd: '2024-03-31', events: [], notes: [] },
  ])
  await upsertBars('600519', '1d', [
    { d: '2024-03-04', o: 1, h: 1, l: 1, c: 1, v: 10 },
    { d: '2024-03-05', o: 1, h: 1, l: 1, c: 1, v: 10 },
  ])
  await widgetsRepo.upsertWidgetByCode({
    courseId,
    sectionId,
    type: 'bar-replay-decision',
    code: '600519',
    specVersion: 1,
    spec: REPLAY_SPEC,
    proofs: [],
  })

  const { deps, widgets } = await loadValidatorBundle(courseId, sectionId)
  assert.deepEqual([...deps.figureIds], [(await repo.listFigures(courseId, sectionId))[0]?.id])
  assert.deepEqual([...deps.stockCodes], ['600519'])
  assert.deepEqual(deps.caseWindows.get('600519'), { from: '2024-03-01', to: '2024-03-31' })
  assert.deepEqual([...(deps.tradingDays.get('600519') ?? [])].sort(), ['2024-03-04', '2024-03-05'])
  assert.equal(deps.replayCodes.get('600519'), 1)
  assert.ok(deps.units.get(unitId))
  assert.equal(widgets.length, 1)
})

test('checkCourseIntegrity：只看已生产节；图示断链 → figure_unresolved；课件缺证明 → widget_unproven；修复后 ready', { skip }, async () => {
  await resetTestDatabase()
  const { courseId } = await seedCourse('就绪度课')
  const body = [
    '# 趋势的定义',
    '',
    '见 [[unit:su_0123456789abcdef|原片演示]]。',
    '',
    `:::figure figureId=${FIGURE_ID} caption="示意"`,
    ':::',
  ].join('\n')
  await seedSection(courseId, '1-1', 1, body, 'complete')
  await seedSection(courseId, '1-2', 2, '# 待制作', 'pending')

  const broken = await checkCourseIntegrity(courseId)
  assert.equal(broken.courseId, courseId)
  assert.equal(broken.approval, 'unsigned')
  assert.equal(broken.ready, false)
  assert.equal(broken.todoCount, 1)
  assert.deepEqual(broken.sections.map((section) => section.sectionId), ['1-1'])
  const figureGate = broken.sections[0]?.gates.find((gate) => gate.gate === 'figure_unresolved')
  assert.equal(figureGate?.ok, false)
  assert.equal(figureGate?.issues[0]?.code, 'figure_ref_unknown')
  assert.equal(figureGate?.issues[0]?.line, 5)
  assert.match(broken.fingerprint, /^[0-9a-f]{64}$/)

  // 补齐图示并把正文引用改到真实 id → 正文过；再放一份没证明行的回放课件 → widget_unproven
  const figureResult = await persistFigures({
    courseId,
    sectionId: '1-1',
    specs: [
      {
        kind: 'diagram',
        caption: '示意',
        template: 'chip-contrast',
        params: { title: '密集 vs 发散', leftLabel: '密集', rightLabel: '发散', leftCount: 12, rightCount: 6 },
      },
    ] as FigureSpec[],
  })
  assert.deepEqual(figureResult.issues, [])
  const realFigureId = (await repo.listFigures(courseId, '1-1'))[0]?.id
  assert.ok(realFigureId)
  await repo.saveSectionBody({ courseId, sectionId: '1-1', dslVersion: 2, body: body.replace(FIGURE_ID, realFigureId) })
  await widgetsRepo.upsertWidgetByCode({
    courseId,
    sectionId: '1-1',
    type: 'bar-replay-decision',
    code: '600519',
    specVersion: 1,
    spec: REPLAY_SPEC,
    proofs: [],
  })
  const unproven = await checkCourseIntegrity(courseId)
  assert.equal(unproven.ready, false)
  const widgetGate = unproven.sections[0]?.gates.find((gate) => gate.gate === 'widget_unproven')
  assert.equal(widgetGate?.ok, false)
  assert.deepEqual(widgetGate?.issues[0]?.widgetIds?.length, 1)

  await widgetsRepo.upsertWidgetByCode({
    courseId,
    sectionId: '1-1',
    type: 'bar-replay-decision',
    code: '600519',
    specVersion: 1,
    spec: REPLAY_SPEC,
    proofs: Object.keys(REPLAY_SPEC.assertions).map((name) => ({ assertion: name, params: {}, detail: '' })),
  })
  const ready = await checkCourseIntegrity(courseId)
  assert.equal(ready.ready, true)
  assert.equal(ready.todoCount, 0)
  assert.ok(ready.sections[0]?.ok)
  assert.notEqual(ready.fingerprint, broken.fingerprint)
})

test('checkCourseIntegrity：正文未落库 / 语法错 → other 门给明确问题', { skip }, async () => {
  await resetTestDatabase()
  const { courseId } = await seedCourse('空节课')
  await seedSection(courseId, '1-1', 1, '# 只有标题', 'complete')
  await query(`UPDATE sections SET body = NULL, body_status = 'none' WHERE course_id = $1`, [courseId])
  const missing = await checkCourseIntegrity(courseId)
  assert.equal(missing.sections[0]?.gates.find((gate) => gate.gate === 'other')?.issues[0]?.code, 'body_missing')

  await repo.saveSectionBody({ courseId, sectionId: '1-1', dslVersion: 2, body: ':::think title=没闭合\n正文' })
  const syntax = await checkCourseIntegrity(courseId)
  assert.equal(syntax.sections[0]?.gates.find((gate) => gate.gate === 'other')?.issues[0]?.code, 'body_syntax_error')
})
