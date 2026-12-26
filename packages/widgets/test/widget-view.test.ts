import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  generateBars,
  widgetType,
  type KlineBar,
  type WidgetAssertionView,
  type WidgetSpec,
  type WidgetView,
} from '@trend-suite/contracts'
import {
  annotatorVerdict,
  assertionSummary,
  barIndexAt,
  branchingNodes,
  calcRows,
  mcqVerdict,
  pathMatchesOptimal,
  patternOptionViews,
  patternVerdict,
  pendingDecision,
  QUIZ_TITLES,
  quizDisplayOrder,
  replayPlan,
  replayVerdict,
  revealAnnotationFor,
  widgetBlurb,
  WIDGET_TITLES,
} from '../src/widgetView'

/**
 * 课件视图模型与判题逻辑（arch/06 §10）：纯函数单测。
 * React DOM 测试在本仓不可行（react-server 条件下无 useEffect），
 * 故「怎么判、怎么算、怎么排」必须在这里钉住。
 */

const CITATIONS = ['su_abc123']

function mcqSpec(answerId = 'b'): WidgetSpec {
  return {
    type: 'mcq-quiz',
    specVersion: 1,
    citations: CITATIONS,
    assertions: { answerUnique: true, termsInConcepts: true },
    question: '什么是趋势？',
    options: [
      { id: 'a', label: '价格的方向性运动' },
      { id: 'b', label: '价格的无方向横盘' },
    ],
    answerId,
    conceptRefs: ['趋势'],
  }
}

test('mcqVerdict：选对选错都给出答案文案', () => {
  const spec = mcqSpec()
  const right = mcqVerdict(spec, 'b')
  assert.equal(right?.correct, true)
  assert.equal(right?.answerText, '价格的无方向横盘')
  const wrong = mcqVerdict(spec, 'a')
  assert.equal(wrong?.correct, false)
  assert.equal(mcqVerdict(spec, null), null)
})

const EXPLAINED_MCQ: WidgetSpec = {
  type: 'mcq-quiz',
  specVersion: 1,
  citations: CITATIONS,
  assertions: { answerUnique: true, termsInConcepts: true },
  question: '什么是趋势？',
  options: [
    { id: 'a', label: '成交量的放大', explain: '量能不是趋势的定义' },
    { id: 'b', label: '价格的方向性运动', explain: '趋势由高低点序列刻画方向' },
    { id: 'c', label: '价格的无方向横盘', explain: '横盘没有方向，不是趋势' },
  ],
  answerId: 'b',
  conceptRefs: ['趋势'],
}

test('mcqVerdict：选项带 explain → 逐项列出（正确项 ok、选错项 bad、其余中性），标题行只报结论', () => {
  const wrong = mcqVerdict(EXPLAINED_MCQ, 'c')
  assert.ok(wrong)
  assert.equal(wrong.correct, false)
  assert.equal(wrong.explain, '正确答案：价格的方向性运动')
  assert.deepEqual(
    wrong.notes.map((note) => [note.label, note.kind]),
    [
      ['成交量的放大', ''],
      ['价格的方向性运动', 'ok'],
      ['价格的无方向横盘', 'bad'],
    ],
  )
  const right = mcqVerdict(EXPLAINED_MCQ, 'b')
  assert.equal(right?.explain, '答对了')
  assert.equal(right?.notes[1]?.kind, 'ok')
  assert.equal(right?.notes[2]?.kind, '')
})

test('mcqVerdict：旧 spec 没有 explain → notes 为空、标题行回落泛语；只有部分选项带 explain 就只列这些', () => {
  const legacy = mcqVerdict(mcqSpec(), 'a')
  assert.deepEqual(legacy?.notes, [])
  assert.equal(legacy?.explain, '再看看选项之间的差别')

  const partial = mcqVerdict({ ...EXPLAINED_MCQ, options: EXPLAINED_MCQ.options.slice(1, 2) }, 'a')
  assert.equal(partial?.notes.length, 1)
  assert.equal(partial?.notes[0]?.kind, 'ok')
  assert.equal(partial?.explain, '正确答案：价格的方向性运动')
})

test('quizDisplayOrder：按课件 id 确定性乱序——是原选项的排列、同 seed 稳定、不同 seed 正确项位置分散', () => {
  const ids = ['a', 'b', 'c', 'd']
  const first = quizDisplayOrder('wgt_0123456789abcdef', ids)
  assert.deepEqual(first, quizDisplayOrder('wgt_0123456789abcdef', ids), '同课件多次渲染顺序一致（SSR 水合不漂）')
  assert.deepEqual([...first].sort(), [...ids].sort(), '是原选项的一个排列，不增不减')
  const positions = new Set<number>()
  for (let i = 0; i < 60; i += 1) {
    const order = quizDisplayOrder(`wgt_${i.toString(16).padStart(16, '0')}`, ids)
    positions.add(order.indexOf('a'))
  }
  assert.ok(positions.size >= 3, `正确项位置应随课件分散（实得 ${[...positions].join(',')}）`)
  assert.ok(positions.has(0) && !(positions.size === 1 && positions.has(0)), '不能总在首位')
  assert.deepEqual(quizDisplayOrder('wgt_x', ['only']), ['only'])
  assert.deepEqual(quizDisplayOrder('wgt_x', []), [])
})

test('mcqVerdict / patternVerdict：传入呈现顺序时 notes 跟呈现顺序同序', () => {
  const order = ['c', 'b', 'a']
  const mcq = mcqVerdict(EXPLAINED_MCQ, 'c', order)
  assert.deepEqual(
    mcq?.notes.map((note) => note.label),
    ['价格的无方向横盘', '价格的方向性运动', '成交量的放大'],
  )
  assert.equal(mcq?.notes[0]?.kind, 'bad')
  assert.equal(mcq?.notes[1]?.kind, 'ok')

  const pattern: WidgetSpec = {
    type: 'pattern-quiz',
    specVersion: 1,
    citations: CITATIONS,
    assertions: { answerUnique: true, distractorsDistinct: true },
    data: { generator: 'uptrend', seed: 11, bars: 40 },
    question: '哪张图是上升趋势？',
    options: [
      { id: 'up', label: '图 A', generator: 'uptrend', seed: 11, bars: 40, explain: '高点与低点依次抬升，方向向上' },
      { id: 'down', label: '图 B', generator: 'downtrend', seed: 22, bars: 40, explain: '高点依次降低，方向向下' },
    ],
    answerId: 'up',
  }
  const natural = patternVerdict(pattern, 'down')
  const shuffled = patternVerdict(pattern, 'down', ['down', 'up'])
  assert.deepEqual(natural?.notes.map((note) => note.label), ['图 A', '图 B'])
  assert.deepEqual(shuffled?.notes.map((note) => note.label), ['图 B', '图 A'])
  assert.equal(shuffled?.explain, natural?.explain)
  assert.equal(shuffled?.correct, false)
})

test('patternOptionViews：选项 K 线由生成器复算，形态只看 bars', () => {
  const spec: WidgetSpec = {
    type: 'pattern-quiz',
    specVersion: 1,
    citations: CITATIONS,
    assertions: { answerUnique: true, distractorsDistinct: true },
    data: { generator: 'uptrend', seed: 11, bars: 40 },
    question: '哪条是上升趋势？',
    options: [
      { id: 'up', label: '上升', generator: 'uptrend', seed: 11, bars: 40 },
      { id: 'down', label: '下降', generator: 'downtrend', seed: 22, bars: 40 },
      { id: 'flat', label: '横盘', generator: 'range', seed: 33, bars: 40 },
    ],
    answerId: 'up',
  }
  const views = patternOptionViews(spec)
  assert.equal(views.length, 3)
  assert.equal(views[0]?.shape, 'uptrend')
  assert.equal(views[1]?.shape, 'downtrend')
  assert.equal(views[2]?.shape, 'range')
  // 同参数必得同一串数值（可重放）
  assert.deepEqual(views[0]?.bars, generateBars('uptrend', 11, 40))
  assert.equal(patternVerdict(spec, 'up')?.correct, true)
  assert.equal(patternVerdict(spec, 'flat')?.correct, false)
})

test('patternVerdict：识图题同样逐项讲为什么——正确图 ok、选错图 bad，标题行给正确答案', () => {
  const spec: WidgetSpec = {
    type: 'pattern-quiz',
    specVersion: 1,
    citations: CITATIONS,
    assertions: { answerUnique: true, distractorsDistinct: true },
    data: { generator: 'uptrend', seed: 11, bars: 40 },
    question: '哪张图是上升趋势？',
    options: [
      { id: 'up', label: '图 A', generator: 'uptrend', seed: 11, bars: 40, explain: '高点与低点依次抬升，方向向上' },
      { id: 'down', label: '图 B', generator: 'downtrend', seed: 22, bars: 40, explain: '高点依次降低，方向向下' },
    ],
    answerId: 'up',
  }
  const wrong = patternVerdict(spec, 'down')
  assert.equal(wrong?.explain, '正确答案：图 A')
  assert.deepEqual(
    wrong?.notes.map((note) => [note.label, note.kind]),
    [
      ['图 A', 'ok'],
      ['图 B', 'bad'],
    ],
  )
})

test('annotatorVerdict：线画在天上 → 不触及且跌破，三项检查都要说人话', () => {
  const spec: WidgetSpec = {
    type: 'kline-annotator',
    specVersion: 1,
    citations: CITATIONS,
    assertions: { trendlineTouches: { min: 2 }, slopeRange: { min: 0, max: 90 }, noBreakBelow: true },
    data: { generator: 'uptrend', seed: 7, bars: 60 },
    task: '画出趋势线',
    solution: { trendline: { startIdx: 5, endIdx: 40 } },
  }
  const none = annotatorVerdict(spec, [])
  assert.equal(none, null)
  const same = annotatorVerdict(spec, [{ idx: 3, price: 100 }, { idx: 3, price: 101 }])
  assert.equal(same, null)

  const far = annotatorVerdict(spec, [
    { idx: 0, price: 1_000_000 },
    { idx: 20, price: 1_000_000 },
  ])
  assert.ok(far)
  assert.deepEqual(far.checks.map((check) => check.name), ['trendlineTouches', 'slopeRange', 'noBreakBelow'])
  assert.equal(far.touched, 0)
  assert.equal(far.breaksBelow, true)
  assert.equal(far.checks.find((check) => check.name === 'trendlineTouches')?.ok, false)
  assert.equal(far.checks.find((check) => check.name === 'noBreakBelow')?.ok, false)
  assert.equal(far.ok, false)
})

test('annotatorVerdict：贴着趋势走 → 触及够数且不跌破', () => {
  const spec: WidgetSpec = {
    type: 'kline-annotator',
    specVersion: 1,
    citations: CITATIONS,
    assertions: { trendlineTouches: { min: 2 }, slopeRange: { min: 0, max: 90 }, noBreakBelow: true },
    data: { generator: 'uptrend', seed: 7, bars: 60 },
    task: '画出趋势线',
    solution: { trendline: { startIdx: 5, endIdx: 40 } },
  }
  const bars = generateBars('uptrend', 7, 60)
  const verdict = annotatorVerdict(spec, [
    { idx: 5, price: bars[5]!.c },
    { idx: 15, price: bars[15]!.c },
  ])
  assert.ok(verdict)
  assert.ok(verdict.touched >= 2)
  assert.equal(verdict.breaksBelow, false)
  assert.equal(verdict.ok, true)
})

test('calcRows：示例按公式复算，答案对不上即 ok=false', () => {
  const spec: WidgetSpec = {
    type: 'calc-trainer',
    specVersion: 1,
    citations: CITATIONS,
    assertions: { examplesRecomputable: true, paramsInBounds: true },
    formula: 'risk-reward',
    inputs: { entryPrice: 10, stopPrice: 8, targetPrice: 14 },
    examples: [
      { inputs: { entryPrice: 10, stopPrice: 8, targetPrice: 14 }, answer: 2 },
      { inputs: { entryPrice: 20, stopPrice: 18, targetPrice: 26 }, answer: 1 },
    ],
    tolerance: 1e-6,
  }
  const rows = calcRows(spec)
  assert.equal(rows.length, 2)
  assert.equal(rows[0]?.ok, true)
  assert.equal(rows[0]?.recomputed, 2)
  assert.equal(rows[1]?.ok, false)
})

test('calcRows：参数越界不猜——recomputed 为 null', () => {
  const spec: WidgetSpec = {
    type: 'calc-trainer',
    specVersion: 1,
    citations: CITATIONS,
    assertions: { examplesRecomputable: true, paramsInBounds: true },
    formula: 'risk-reward',
    inputs: { entryPrice: 10, stopPrice: 12, targetPrice: 14 },
    examples: [{ inputs: { entryPrice: 10, stopPrice: 12, targetPrice: 14 }, answer: 1 }],
  }
  const rows = calcRows(spec)
  assert.equal(rows[0]?.recomputed, null)
  assert.equal(rows[0]?.ok, false)
})

// ---------------------------------------------------------------- 逐根回放

const REPLAY_BARS: KlineBar[] = [
  { d: '2024-03-01', o: 10, h: 11, l: 9.5, c: 10.5, v: 100 },
  { d: '2024-03-04', o: 10.5, h: 12, l: 10, c: 11.5, v: 120 },
  { d: '2024-03-05', o: 11.5, h: 12.5, l: 11, c: 11, v: 90 },
  { d: '2024-03-06', o: 11, h: 13, l: 10.8, c: 12.5, v: 150 },
  { d: '2024-03-07', o: 12.5, h: 13.5, l: 12, c: 13, v: 170 },
]

function replaySpec(): WidgetSpec {
  return {
    type: 'bar-replay-decision',
    specVersion: 1,
    citations: CITATIONS,
    assertions: {
      answerUnique: true,
      decisionPointsGrounded: true,
      revealMonotonic: true,
      annotationTermsGrounded: true,
    },
    code: '600519',
    window: { from: '2024-03-01', to: '2024-03-07' },
    overlays: [{ atDate: '2024-03-04', label: '起涨' }],
    annotations: [
      { unitId: 'su_abc123', atMs: 1000, kind: 'structure', d: '2024-03-05', label: '回踩不破' },
      { unitId: 'su_abc123', atMs: 2000, kind: 'invalidation', d: '2024-03-07', label: '跌破失效' },
    ],
    decisions: [
      {
        atDate: '2024-03-04',
        question: '这根之后该做什么？',
        options: [{ label: '持有' }, { label: '减仓' }],
        correct: '持有',
        revealText: '结构未破坏，继续持有。',
        unitId: 'su_abc123',
        atMs: 1000,
      },
      {
        atDate: '2024-03-06',
        question: '现在？',
        options: [{ label: '加仓' }, { label: '离场' }],
        correct: '离场',
        revealText: '跌破结构位，离场。',
        unitId: 'su_abc123',
        atMs: 2000,
      },
    ],
  }
}

test('barIndexAt：日期归位到窗口内最后一根，找不到不伪造', () => {
  assert.equal(barIndexAt(REPLAY_BARS, '2024-03-04'), 1)
  assert.equal(barIndexAt(REPLAY_BARS, '2024-03-05'), 2)
  assert.equal(barIndexAt(REPLAY_BARS, '2024-02-01'), -1)
})

test('replayPlan：判断点与标注按交易日归位、按位置排序', () => {
  const plan = replayPlan(replaySpec(), REPLAY_BARS)
  assert.ok(plan)
  assert.equal(plan.bars.length, 5)
  assert.deepEqual(plan.points.map((point) => point.barIdx), [1, 3])
  assert.deepEqual(plan.marks.map((mark) => mark.barIdx), [2, 4])
  assert.equal(plan.overlays[0]?.barIdx, 1)
})

test('pendingDecision：揭示到判断点才出题，已答过的不再问', () => {
  const plan = replayPlan(replaySpec(), REPLAY_BARS)
  assert.ok(plan)
  assert.equal(pendingDecision(plan, 2, 0)?.decision.atDate, '2024-03-04')
  // 第一个已答 → 轮到第二个
  assert.equal(pendingDecision(plan, 4, 1)?.decision.atDate, '2024-03-06')
  // 还没揭示到 → 不出题
  assert.equal(pendingDecision(plan, 2, 1), null)
})

test('revealAnnotationFor / replayVerdict：揭晓标注与判题', () => {
  const plan = replayPlan(replaySpec(), REPLAY_BARS)
  assert.ok(plan)
  const first = plan.points[0]!.decision
  assert.equal(revealAnnotationFor(plan, first)?.annotation.label, '回踩不破')
  assert.equal(replayVerdict(first, '持有').correct, true)
  assert.equal(replayVerdict(first, '减仓').correct, false)
  assert.equal(replayVerdict(first, '减仓').correctLabel, '持有')
  assert.deepEqual(replayVerdict(first, '持有').notes, [], '旧 spec 无 explain → 空数组')
})

test('replayVerdict：逐项解释同选择题口径（正确项 ok、选错项 bad、其余中性）', () => {
  const plan = replayPlan(replaySpec(), REPLAY_BARS)
  assert.ok(plan)
  const decision = {
    ...plan.points[0]!.decision,
    options: [
      { label: '持有', explain: '结构未破坏，继续持有' },
      { label: '减仓', explain: '本节判据没有给出离场信号' },
    ],
  }
  assert.deepEqual(
    replayVerdict(decision, '减仓').notes.map((note) => [note.label, note.kind]),
    [
      ['持有', 'ok'],
      ['减仓', 'bad'],
    ],
  )
  assert.deepEqual(
    replayVerdict(decision, '持有').notes.map((note) => [note.label, note.kind]),
    [
      ['持有', 'ok'],
      ['减仓', ''],
    ],
  )
})

test('branchingNodes / pathMatchesOptimal：走的路与最优路一致才算过', () => {
  const spec: WidgetSpec = {
    type: 'branching-scenario',
    specVersion: 1,
    citations: CITATIONS,
    assertions: { graphAcyclic: true, allPathsTerminate: true, optimalPathReachable: true, feedbackNonEmpty: true },
    scenario: '行情转弱怎么办？',
    nodes: [
      {
        id: 'n1',
        prompt: '先看什么？',
        options: [{ label: '看结构', next: 'n2', feedback: '结构优先' }],
      },
      {
        id: 'n2',
        prompt: '结构破了怎么办？',
        options: [{ label: '离场', next: null, feedback: '保住本金' }],
      },
    ],
    entryId: 'n1',
    optimalPath: ['n1', 'n2'],
  }
  assert.equal(branchingNodes(spec).length, 2)
  assert.equal(pathMatchesOptimal(spec, ['n1', 'n2']), true)
  assert.equal(pathMatchesOptimal(spec, ['n1']), false)
  assert.equal(pathMatchesOptimal(spec, ['n2', 'n1']), false)
})

// ---------------------------------------------------------------- 教师可见面文案（零内部码）

/** 生产实案（2026-12）：课件页签露出 bar-replay-decision / checklist / annotationTermsGrounded。 */

function viewOf(spec: WidgetSpec, assertions: WidgetAssertionView[] = []): WidgetView {
  return {
    id: 'w1',
    sectionId: '1-1',
    type: spec.type,
    code: spec.type === 'bar-replay-decision' ? '600519' : null,
    specVersion: 1,
    version: 1,
    spec,
    assertions,
    citations: [],
  }
}

test('WIDGET_TITLES：12 类全有中文名，与契约 widgetType 一一对应', () => {
  assert.deepEqual(Object.keys(WIDGET_TITLES).sort(), [...widgetType.options].sort())
  assert.equal(WIDGET_TITLES['bar-replay-decision'], '逐根回放')
  assert.equal(WIDGET_TITLES['interactive-artifact'], '互动实验')
  assert.equal(WIDGET_TITLES.checklist, '检查清单')
})

test('QUIZ_TITLES：练习题四类换成题的话语义，键都是合法 widgetType', () => {
  assert.deepEqual(Object.keys(QUIZ_TITLES).sort(), ['calc-trainer', 'flashcards', 'mcq-quiz', 'pattern-quiz'])
  for (const key of Object.keys(QUIZ_TITLES)) {
    assert.ok((widgetType.options as readonly string[]).includes(key), `${key} 是合法 widgetType`)
  }
  assert.equal(QUIZ_TITLES['mcq-quiz'], '选择题')
  assert.equal(QUIZ_TITLES['pattern-quiz'], '识图题')
  assert.equal(QUIZ_TITLES['calc-trainer'], '计算题')
})

test('assertionSummary：断言名不进文案——全绿报「校验通过 · N 项」，有挂报「校验 x/y」并聚合中文批语', () => {
  const allPass = assertionSummary([
    { name: 'annotationTermsGrounded', status: 'pass', detail: '揭晓文案含概念词' },
    { name: 'revealMonotonic', status: 'pass', detail: '' },
  ])
  assert.ok(allPass)
  assert.equal(allPass.text, '校验通过 · 2 项')
  assert.equal(allPass.allPass, true)
  assert.equal(allPass.detail, '揭晓文案含概念词')

  const partial = assertionSummary([
    { name: 'annotationTermsGrounded', status: 'fail', detail: '揭晓文案未包含任何概念词' },
    { name: 'revealMonotonic', status: 'pass', detail: '判断点日期严格递增' },
  ])
  assert.ok(partial)
  assert.equal(partial.text, '校验 1/2')
  assert.equal(partial.allPass, false)
  assert.match(partial.detail, /未包含任何概念词/)

  for (const summary of [allPass, partial]) {
    assert.doesNotMatch(summary!.text, /annotationTermsGrounded|revealMonotonic/)
  }
  assert.equal(assertionSummary([]), null)
})

test('widgetBlurb：逐类人话简介，type/公式内部码不出现', () => {
  assert.equal(widgetBlurb(viewOf(mcqSpec())), '什么是趋势？')
  assert.equal(
    widgetBlurb(
      viewOf({
        type: 'calc-trainer',
        specVersion: 1,
        citations: CITATIONS,
        assertions: { examplesRecomputable: true, paramsInBounds: true },
        formula: 'risk-reward',
        inputs: { entryPrice: 10, stopPrice: 8, targetPrice: 14 },
        examples: [{ inputs: { entryPrice: 10, stopPrice: 8, targetPrice: 14 }, answer: 3 }],
      }),
    ),
    '盈亏比 = 止盈空间 ÷ 止损空间',
  )
  assert.equal(
    widgetBlurb(
      viewOf({
        type: 'bar-replay-decision',
        specVersion: 1,
        citations: CITATIONS,
        code: '600519',
        window: { from: '2024-03-01', to: '2024-06-30' },
        annotations: [{ unitId: 'su_abc123', atMs: 0, kind: 'structure', d: '2024-03-04', label: '结构抬升' }],
        decisions: [
          {
            atDate: '2024-03-01',
            question: '持有还是减仓？',
            options: [{ label: '持有' }, { label: '减仓' }],
            correct: '持有',
            revealText: '重心继续上移。',
            unitId: 'su_abc123',
            atMs: 0,
          },
        ],
        assertions: { answerUnique: true },
      }),
    ),
    '案例股 600519 · 1 个判断点',
  )
})

test('widgetBlurb：长文截断且内联锚折叠为标签（[[unit:…]] 原文不露）', () => {
  const longTitle = `[[unit:su_abc|证据]]${'很'.repeat(50)}`
  const blurb = widgetBlurb(
    viewOf({
      type: 'checklist',
      specVersion: 1,
      citations: CITATIONS,
      title: longTitle,
      items: [{ text: '周期是否统一' }, { text: '高低点是否抬升' }, { text: '量能是否配合' }],
      assertions: { itemsNonEmpty: true },
    }),
  )
  assert.doesNotMatch(blurb, /su_abc|\[\[unit/)
  assert.ok(blurb.startsWith('证据'))
  assert.ok(blurb.length <= 41)
  assert.ok(blurb.endsWith('…'))
})

test('widgetBlurb：互动实验用实验标题，HTML / key 内部码不进简介', () => {
  const blurb = widgetBlurb(
    viewOf({
      type: 'interactive-artifact',
      specVersion: 1,
      citations: CITATIONS,
      assertions: { artifactWithinSize: true, artifactNoExternalRefs: true, artifactScriptSyntax: true },
      key: 'position-lab',
      title: '仓位与回撤实验',
      html: '<style>.a{}</style><script>fetch("x")</script>',
    }),
  )
  assert.equal(blurb, '仓位与回撤实验')
  assert.doesNotMatch(blurb, /position-lab|<style|script/)
})
