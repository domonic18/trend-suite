import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { DslIssue } from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { validateDsl, type ValidatorDeps } from './validator'

/**
 * DSL 第 2 层语义校验（arch/06 §2.4）：错误码全表至少一例。
 * figures 层的错误码（sec_not_grounded / *_quota_exceeded 图示侧等）
 * 在 production/figures.test.ts 覆盖。
 */

const DEPS: ValidatorDeps = {
  figureIds: new Set(['fig_ok1', 'fig_ok2']),
  units: new Map([['su_ok1', { assetId: 'med_a1', startMs: 10_000, endMs: 60_000 }]]),
  stockCodes: new Set(['600519']),
  terms: ['趋势', '级别', '筹码分布'],
  caseWindows: new Map([['600519', { from: '2024-03-01', to: '2024-06-30' }]]),
  tradingDays: new Map([['600519', new Set(['2024-03-01', '2024-03-04', '2024-03-05'])]]),
  replayCodes: new Map([['600519', 1]]),
  labKeys: new Map(),
}

const OK_DEPS = DEPS

function issuesOf(source: string, deps: ValidatorDeps = OK_DEPS, version = 2): DslIssue[] {
  return validateDsl(parseDsl(source, version), deps)
}

function codeOf(issues: DslIssue[]): string[] {
  return issues.map((issue) => issue.code)
}

test('合规正文全过：五段骨架 + 锚点 + 块 + clip 落窗', () => {
  const source = [
    '# 1. 趋势的定义',
    '',
    '趋势是方向，讲师在 [[unit:su_ok1|原片演示]] 里逐笔画线，实例看 [[stock:600519|贵州茅台]]。',
    '',
    ':::sidenote title=趋势',
    '价格的运行方向，由高低点序列刻画。',
    ':::',
    '',
    ':::think title=想一想',
    '横住算不算趋势？',
    ':::',
    '',
    ':::clip assetId=med_a1 from=20 to=50 unitId=su_ok1 caption="逐笔画线片段"',
    ':::',
    '',
    ':::figure figureId=fig_ok1 caption="讲师手绘趋势线"',
    ':::',
  ].join('\n')
  assert.deepEqual(issuesOf(source), [])
})

test('figure_ref_unknown：:::figure 引用不在本节图示集', () => {
  const issues = issuesOf([':::figure figureId=fig_ghost caption="幽灵图"', ':::'].join('\n'))
  assert.ok(codeOf(issues).includes('figure_ref_unknown'))
  assert.equal(issues[0]?.line, 1)
})

test('unit_ref_unknown：块属性 unitId 不存在（board 必带 unitId）', () => {
  const issues = issuesOf([':::board unitId=su_ghost', '板书内容', ':::'].join('\n'))
  assert.ok(codeOf(issues).includes('unit_ref_unknown'))
})

test('unit_anchor_unknown：内联证据锚不存在（带行号）', () => {
  const issues = issuesOf('正文提到 [[unit:su_ghost|幽灵]] 这一段。')
  assert.ok(codeOf(issues).includes('unit_anchor_unknown'))
  assert.equal(issues.find((i) => i.code === 'unit_anchor_unknown')?.line, 1)
})

test('素材单元 id 写错一位：诊断给最近似候选（内联锚与块属性同规则）', () => {
  const anchorIssues = issuesOf('正文提到 [[unit:su_ok11|补零了]] 这一段。')
  const anchorIssue = anchorIssues.find((i) => i.code === 'unit_anchor_unknown')
  assert.ok(anchorIssue)
  assert.match(anchorIssue.message, /是否想写 su_ok1？/)
  assert.equal(anchorIssue.suggestion, 'su_ok1')

  const blockIssues = issuesOf([':::board unitId=su_ok11', '板书内容', ':::'].join('\n'))
  const blockIssue = blockIssues.find((i) => i.code === 'unit_ref_unknown')
  assert.ok(blockIssue)
  assert.match(blockIssue.message, /是否想写 su_ok1？/)
  assert.equal(blockIssue.suggestion, 'su_ok1')
})

test('JSON 写在指令行 / 指令行写了正文：诊断点明位置并给出正确写法', () => {
  const jsonOnDirective = issuesOf([':::cards {"items":[{"title":"甲","desc":"乙"}]}', ':::'].join('\n'))
  const jsonIssue = jsonOnDirective.find((i) => i.code === 'body_schema_failed')
  assert.ok(jsonIssue)
  assert.match(jsonIssue.message, /:::cards body 不是合法 JSON——JSON 写在了指令行/)
  assert.match(jsonIssue.message, /写在指令行下一行、单独一行的 ::: 之前/)

  const emptyJson = issuesOf([':::cards', ':::'].join('\n'))
  assert.match(
    emptyJson.find((i) => i.code === 'body_schema_failed')?.message ?? '',
    /块体为空；JSON 写在指令行与单独一行的 ::: 之间/,
  )

  const annotationOnDirective = issuesOf([
    ':::annotation unitId=su_ok1 assetId=med_a1 code=600519 kind=structure atMs=30000 {"d":"2024-03-01"}',
    ':::',
  ].join('\n'))
  assert.match(
    annotationOnDirective.find((i) => i.code === 'body_schema_failed')?.message ?? '',
    /:::annotation body 不是合法 JSON——JSON 写在了指令行/,
  )

  const emptyBoard = issuesOf([':::board unitId=su_ok1', ':::'].join('\n'))
  assert.match(
    emptyBoard.find((i) => i.code === 'body_schema_failed')?.message ?? '',
    /^:::board 正文须 1~500 字（得到 0）——正文须写在指令行下一行、单独一行的 ::: 之前/,
  )

  const proseOnDirective = issuesOf([':::board unitId=su_ok1 板书内容写在了指令行', ':::'].join('\n'))
  assert.match(
    proseOnDirective.find((i) => i.code === 'body_schema_failed')?.message ?? '',
    /^:::board 正文须 1~500 字（得到 0）——正文写在了指令行？/,
  )
})

test('stock_not_in_list：个股锚不在本节案例股清单', () => {
  const issues = issuesOf('对照 [[stock:000001|平安银行]] 看走势。')
  assert.ok(codeOf(issues).includes('stock_not_in_list'))
})

test('sidenote 衍生术语软提醒不阻断：表外词放行并记 note（含最近似建议），缺 title 仍硬拦', () => {
  const notes: string[] = []
  const issues = validateDsl(parseDsl([':::sidenote title=趋势线', '画线工具。', ':::'].join('\n'), 2), OK_DEPS, notes)
  assert.deepEqual(issues, [])
  assert.equal(notes.length, 1)
  assert.match(notes[0] ?? '', /趋势线/)
  assert.match(notes[0] ?? '', /趋势/, '相近术语应出现在软提醒中')

  const hitNotes: string[] = []
  assert.deepEqual(
    validateDsl(parseDsl([':::sidenote title=筹码分布', '成本分布。', ':::'].join('\n'), 2), OK_DEPS, hitNotes),
    [],
  )
  assert.deepEqual(hitNotes, [], '命中概念表时不发软提醒')
})

test('clip 毫秒口径与兼容：优先 fromMs/toMs，from/to 误填毫秒自动归位并记 note', () => {
  const msOk = issuesOf([':::clip assetId=med_a1 fromMs=20000 toMs=50000 unitId=su_ok1 caption="毫秒窗"', ':::'].join('\n'))
  assert.deepEqual(msOk, [])

  const notes: string[] = []
  const coerced = validateDsl(
    parseDsl([':::clip assetId=med_a1 from=20000 to=50000 unitId=su_ok1 caption="误填毫秒"', ':::'].join('\n'), 2),
    OK_DEPS,
    notes,
  )
  assert.deepEqual(coerced, [])
  assert.equal(notes.length, 1)
  assert.match(notes[0] ?? '', /按毫秒自动归位/)
})

test('clip_not_grounded：非整数窗 / 超 60s / 素材不一致 / 落窗外', () => {
  const badInt = issuesOf([':::clip assetId=med_a1 from=abc to=30 unitId=su_ok1 caption="片段"', ':::'].join('\n'))
  assert.ok(codeOf(badInt).includes('clip_not_grounded'))

  const tooLong = issuesOf([':::clip assetId=med_a1 from=0 to=61 unitId=su_ok1 caption="超长片段"', ':::'].join('\n'))
  assert.ok(codeOf(tooLong).includes('clip_not_grounded'))
  assert.ok(tooLong[0]?.message.includes('60s'))

  const wrongAsset = issuesOf([':::clip assetId=med_other from=10 to=30 unitId=su_ok1 caption="错素材片段"', ':::'].join('\n'))
  assert.ok(codeOf(wrongAsset).some((c) => c === 'clip_not_grounded' || c === 'unit_ref_unknown' || c === 'body_schema_failed'))

  const outOfWindow = issuesOf([':::clip assetId=med_a1 from=70 to=80 unitId=su_ok1 caption="窗外片段"', ':::'].join('\n'))
  assert.ok(codeOf(outOfWindow).includes('clip_not_grounded'))
  assert.ok(outOfWindow[0]?.message.includes('素材单元窗'))
})

test('directive_not_in_version：v2 块在 dslVersion=1 被版本门禁拒', () => {
  const issues = issuesOf([':::annotation unitId=su_ok1', '批注内容', ':::'].join('\n'), OK_DEPS, 1)
  assert.ok(codeOf(issues).includes('directive_not_in_version'))
  assert.ok(issues[0]?.message.includes('v2'))
})

test('body_schema_failed：JSON 块形状与字段约束', () => {
  // 不是 JSON
  const notJson = issuesOf([':::cards', '这不是JSON', ':::'].join('\n'))
  assert.ok(codeOf(notJson).includes('body_schema_failed'))
  // timeline events 日期形状
  const badDate = issuesOf([':::timeline', JSON.stringify({ events: [{ date: '2024/3/5', title: 'x' }, { date: '2024-03-06', title: 'y' }, { date: '2024-03-07', title: 'z' }] }), ':::'].join('\n'))
  assert.ok(codeOf(badDate).includes('body_schema_failed'))
  // cards 6 张可过、超 6 张拒
  const sixCards = issuesOf([
    ':::cards',
    JSON.stringify({ items: Array.from({ length: 6 }, (_, i) => ({ title: `卡${i}`, desc: 'x' })) }),
    ':::',
  ].join('\n'))
  assert.deepEqual(sixCards, [])
  const tooMany = issuesOf([
    ':::cards',
    JSON.stringify({ items: Array.from({ length: 7 }, (_, i) => ({ title: `卡${i}`, desc: 'x' })) }),
    ':::',
  ].join('\n'))
  assert.ok(codeOf(tooMany).includes('body_schema_failed'))
  // sidenote 缺 title
  const noTitle = issuesOf([':::sidenote', '边注内容。', ':::'].join('\n'))
  assert.ok(codeOf(noTitle).includes('body_schema_failed'))
  // think title 超长
  const longTitle = issuesOf([`:::think title=${'超'.repeat(51)}`, '内容', ':::'].join('\n'))
  assert.ok(codeOf(longTitle).includes('body_schema_failed'))
  // warn variant 不在四型
  const badVariant = issuesOf([':::warn title=注意 variant=panic', '内容', ':::'].join('\n'))
  assert.ok(codeOf(badVariant).includes('body_schema_failed'))
})

test('配额：think≤3 / sidenote≤16 / cards≤4 / clip≤3 / figure≤8（首个越界块报错带行号）', () => {
  const think = Array.from({ length: 4 }, (_, i) => [`:::think title=问题${i}`, '内容', ':::', ''].flat()).flat()
  const thinkIssues = issuesOf(think.join('\n'))
  assert.ok(codeOf(thinkIssues).includes('think_quota_exceeded'))
  assert.equal(thinkIssues.find((i) => i.code === 'think_quota_exceeded')?.line, 13)

  const sidenotes = Array.from({ length: 17 }, (_, i) => [`:::sidenote title=${i % 2 === 0 ? '趋势' : '级别'}`, '注', ':::', ''].flat()).flat()
  assert.ok(codeOf(issuesOf(sidenotes.join('\n'))).includes('sidenote_quota_exceeded'))

  const cards = Array.from({ length: 5 }, () => [':::cards', JSON.stringify({ items: [{ t: 'a', d: 'x' }] }), ':::', ''].flat()).flat()
  assert.ok(codeOf(issuesOf(cards.join('\n'))).includes('cards_quota_exceeded'))

  const clips = Array.from({ length: 4 }, (_, i) => [`:::clip assetId=med_a1 from=${i * 10} to=${i * 10 + 5} unitId=su_ok1 caption="片段${i}"`, ':::', ''].flat()).flat()
  assert.ok(codeOf(issuesOf(clips.join('\n'))).includes('clip_quota_exceeded'))

  const figures = Array.from({ length: 9 }, (_, i) => [`:::figure figureId=fig_ok1 caption="图${i}"`, ':::', ''].flat()).flat()
  assert.ok(codeOf(issuesOf(figures.join('\n'))).includes('figure_quota_exceeded'))
})

// ---------------------------------------------------------------- DSL v2 溯源块

const ANNOTATION_BODY = JSON.stringify({
  d: '2024-03-01',
  label: '起点',
  quote: '这里就是起涨点',
  glossary: ['趋势'],
})

function annotationBlock(attrs: string, body = ANNOTATION_BODY): string {
  return [`:::annotation ${attrs}`, body, ':::'].join('\n')
}

test('annotation 合规：素材窗内 + 案例窗内真实交易日 + 术语在概念表', () => {
  const issues = issuesOf(annotationBlock('unitId=su_ok1 assetId=med_a1 code=600519 kind=structure atMs=30000'))
  assert.deepEqual(issues, [])
})

test('annotation_not_grounded：atMs 落素材窗外 / 素材不一致', () => {
  const outOfUnit = issuesOf(annotationBlock('unitId=su_ok1 assetId=med_a1 code=600519 kind=structure atMs=5000'))
  assert.ok(codeOf(outOfUnit).includes('annotation_not_grounded'))

  const wrongAsset = issuesOf(annotationBlock('unitId=su_ok1 assetId=med_other code=600519 kind=structure atMs=30000'))
  assert.ok(codeOf(wrongAsset).includes('annotation_not_grounded'))
})

test('annotation_date_out_of_window / annotation_date_not_trading_day：日期两头都要守住', () => {
  const outOfWindow = issuesOf(
    annotationBlock('unitId=su_ok1 assetId=med_a1 code=600519 kind=structure atMs=30000', JSON.stringify({
      d: '2024-07-01', label: '越界', quote: '窗外', glossary: ['趋势'],
    })),
  )
  assert.ok(codeOf(outOfWindow).includes('annotation_date_out_of_window'))

  const notTrading = issuesOf(
    annotationBlock('unitId=su_ok1 assetId=med_a1 code=600519 kind=structure atMs=30000', JSON.stringify({
      d: '2024-03-02', label: '周六', quote: '休市日', glossary: ['趋势'],
    })),
  )
  assert.ok(codeOf(notTrading).includes('annotation_date_not_trading_day'))
})

test('annotation_term_unknown：glossary 术语不在概念表（带最近似建议）', () => {
  const issues = issuesOf(
    annotationBlock('unitId=su_ok1 assetId=med_a1 code=600519 kind=structure atMs=30000', JSON.stringify({
      d: '2024-03-01', label: '起点', quote: '原话', glossary: ['均线'],
    })),
  )
  const issue = issues.find((i) => i.code === 'annotation_term_unknown')
  assert.ok(issue)
  assert.equal(issue?.term, '均线')
})

test('replay_widget_unknown / replay_widget_ambiguous：code 定位不到或定位不唯一', () => {
  const unknown = issuesOf(
    [':::replay code=600519 caption="逐根回放"', ':::'].join('\n'),
    { ...OK_DEPS, replayCodes: new Map() },
  )
  assert.ok(codeOf(unknown).includes('replay_widget_unknown'))

  const ambiguous = issuesOf(
    [':::replay code=600519 caption="逐根回放"', ':::'].join('\n'),
    { ...OK_DEPS, replayCodes: new Map([['600519', 2]]) },
  )
  assert.ok(codeOf(ambiguous).includes('replay_widget_ambiguous'))

  const ok = issuesOf([':::replay code=600519 caption="逐根回放"', ':::'].join('\n'))
  assert.deepEqual(ok, [])
})

test(':::lab（DSL v3）：key 归一化后定位互动实验，caption 可缺省', () => {
  const deps: ValidatorDeps = { ...OK_DEPS, labKeys: new Map([['damping-lab', 1]]) }
  const ok = issuesOf(
    ['正文段', '', ':::lab key="damping_lab" caption="阻尼衰减实验室"', ':::'].join('\n'),
    deps,
    3,
  )
  assert.deepEqual(ok, [])
  const noCaption = issuesOf([':::lab key="damping-lab"', ':::'].join('\n'), deps, 3)
  assert.deepEqual(noCaption, [])
})

test(':::lab 版本门禁：dslVersion=2 正文见到即拒 directive_not_in_version', () => {
  const deps: ValidatorDeps = { ...OK_DEPS, labKeys: new Map([['damping-lab', 1]]) }
  const issues = issuesOf([':::lab key="damping-lab"', ':::'].join('\n'), deps, 2)
  assert.ok(codeOf(issues).includes('directive_not_in_version'))
})

test('lab_widget_unknown / lab_widget_ambiguous：key 在 artifact 桶里定位不到或定位不唯一', () => {
  const unknown = issuesOf(
    [':::lab key="ghost-lab"', ':::'].join('\n'),
    { ...OK_DEPS, labKeys: new Map([['damping-lab', 1]]) },
    3,
  )
  assert.ok(codeOf(unknown).includes('lab_widget_unknown'))

  const ambiguous = issuesOf(
    [':::lab key="damping-lab"', ':::'].join('\n'),
    { ...OK_DEPS, labKeys: new Map([['damping-lab', 2]]) },
    3,
  )
  assert.ok(codeOf(ambiguous).includes('lab_widget_ambiguous'))
})

test('lab_quota_exceeded：每节 :::lab ≤ 4', () => {
  const blocks = Array.from({ length: 5 }, () => [':::lab key="damping-lab"', ':::'].join('\n'))
  const issues = issuesOf(
    blocks.join('\n\n'),
    { ...OK_DEPS, labKeys: new Map([['damping-lab', 1]]) },
    3,
  )
  assert.deepEqual(codeOf(issues), ['lab_quota_exceeded'])
})

test(':::lab 属性：key 缺失或过长报 body_schema_failed', () => {
  const missing = issuesOf([':::lab caption="缺 key"', ':::'].join('\n'), OK_DEPS, 3)
  assert.ok(codeOf(missing).includes('body_schema_failed'))
  const tooLong = issuesOf([`:::lab key="${'k'.repeat(41)}"`, ':::'].join('\n'), OK_DEPS, 3)
  assert.ok(codeOf(tooLong).includes('body_schema_failed'))
})
