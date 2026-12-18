import { test } from 'node:test'
import assert from 'node:assert/strict'
import { batchWidgetDraftList, resolveClipWindow, widgetDraft } from '../src/index'

/**
 * 草稿契约的引用完整性门卫（arch/06 §9）：
 * 引用类字段必须指向本课件已定义的节点 id（next 另可为 JSON null）。
 * 回归钉死生产实案（2026-12，两节挂起）：模型把终点写成字符串 "null"/"/"，
 * 旧形状关照常放行，图断言又误报「有环」，三次自纠全部脱靶——
 * 这两个坏样本必须被形状关当场拦下，且批语给修法、不提「有环」。
 */

const BASE = { citations: ['su_0123456789abcdef'] }
const ASSERTIONS = { graphAcyclic: true, allPathsTerminate: true, optimalPathReachable: true, feedbackNonEmpty: true }

function branching(overrides: Record<string, unknown> = {}): unknown {
  return {
    type: 'branching-scenario',
    ...BASE,
    assertions: ASSERTIONS,
    scenario: '趋势延续还是反转？',
    entryId: 'n1',
    optimalPath: ['n1', 'n2'],
    nodes: [
      {
        id: 'n1',
        prompt: '这一段之后怎么办？',
        options: [
          { label: '顺势持有', next: 'n2', feedback: '顺势是对的' },
          { label: '立即离场', next: null, feedback: '离场太早' },
        ],
      },
      { id: 'n2', prompt: '回踩前低怎么办？', options: [{ label: '继续持有', next: null, feedback: '回踩不破前低' }] },
    ],
    ...overrides,
  }
}

/** 拒绝时的全部批语（path + message），断言批语质量用。 */
function rejectsOf(value: unknown): string[] {
  const parsed = widgetDraft.safeParse(value)
  assert.ok(!parsed.success, '坏样本应被草稿契约拒绝')
  return parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
}

test('branching-scenario：终点写 JSON null 的草稿通过形状关', () => {
  const parsed = widgetDraft.safeParse(branching())
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues))
})

test('生产实案 n3：next 写字符串 "null" 被门卫拦下，批语给修法且不提「有环」', () => {
  const messages = rejectsOf(branching({ nodes: [
    { id: 'n1', prompt: '怎么办？', options: [{ label: '到头了', next: 'null', feedback: 'x' }] },
    { id: 'n2', prompt: '怎么办？', options: [{ label: '离场', next: null, feedback: 'x' }] },
  ] }))
  assert.ok(messages.some((m) => m.includes('nodes.0.options.0.next')), messages.join(' | '))
  assert.ok(messages.some((m) => m.includes('JSON null')), '批语必须点明修法（终点写 JSON null）')
  assert.ok(messages.every((m) => !m.includes('有环')), '门卫批语不得误报「有环」')
})

test('生产实案 n14：next 写 "/" 这类占位字符串同样被拦下', () => {
  const messages = rejectsOf(branching({ nodes: [
    { id: 'n1', prompt: '怎么办？', options: [{ label: '到头了', next: '/', feedback: 'x' }] },
    { id: 'n2', prompt: '怎么办？', options: [{ label: '离场', next: null, feedback: 'x' }] },
  ] }))
  assert.ok(messages.some((m) => m.includes('/') && m.includes('JSON null')), messages.join(' | '))
})

test('entryId 悬空被拦下，path 指到 entryId', () => {
  const messages = rejectsOf(branching({ entryId: 'n9', optimalPath: ['n9', 'n2'] }))
  assert.ok(messages.some((m) => m.startsWith('entryId:')), messages.join(' | '))
})

test('optimalPath 引用悬空节点被拦下，path 带下标', () => {
  const messages = rejectsOf(branching({ optimalPath: ['n1', 'ghost'] }))
  assert.ok(messages.some((m) => m.startsWith('optimalPath.1:')), messages.join(' | '))
})

test('assertions 可省略，step-reveal markers[].price 可省略，批量上限 8 份并支持 merge=append', () => {
  const noAssertions = branching() as Record<string, unknown>
  delete noAssertions.assertions
  assert.equal(widgetDraft.safeParse(noAssertions).success, true, '省略 assertions 过草稿契约')

  const stepRevealNoPrice = {
    type: 'step-reveal',
    ...BASE,
    data: { generator: 'uptrend', seed: 42, bars: 60 },
    steps: [
      { title: '第一段', fromIdx: 0, toIdx: 19, markers: [{ idx: 8, label: '突破点' }], conclusion: '重心上移' },
      { title: '第二段', fromIdx: 20, toIdx: 39, conclusion: '趋势延续' },
    ],
    finalConclusion: '趋势完整成立',
  }
  assert.equal(widgetDraft.safeParse(stepRevealNoPrice).success, true, 'step-reveal 省略 price 过草稿契约')

  const eight = Array.from({ length: 8 }, () => stepRevealNoPrice)
  assert.equal(batchWidgetDraftList.safeParse({ widgets: eight, merge: 'append' }).success, true)
  assert.equal(batchWidgetDraftList.safeParse({ widgets: [...eight, stepRevealNoPrice] }).success, false)
})

test('resolveClipWindow：优先 fromMs/toMs，兼容 from/to 秒及毫秒误填容错', () => {
  const unit = { startMs: 20_000, endMs: 50_000 }
  assert.deepEqual(resolveClipWindow({ fromMs: '22000', toMs: '45000' }, unit), {
    fromMs: 22_000,
    toMs: 45_000,
    normalizedFromMs: false,
  })
  assert.deepEqual(resolveClipWindow({ from: '22', to: '45' }, unit), {
    fromMs: 22_000,
    toMs: 45_000,
    normalizedFromMs: false,
  })
  assert.deepEqual(resolveClipWindow({ from: '22000', to: '45000' }, unit), {
    fromMs: 22_000,
    toMs: 45_000,
    normalizedFromMs: true,
  })
  // 小数值落在窗外（如 100s）不误按毫秒归位
  assert.deepEqual(resolveClipWindow({ from: '70', to: '100' }, unit), {
    fromMs: 70_000,
    toMs: 100_000,
    normalizedFromMs: false,
  })
  assert.equal(resolveClipWindow({ fromMs: '45000', toMs: '22000' }, unit), null)
})

// ---------------------------------------------------------------- 形状关前移的生产实案（2026-12 趋势总论）

test('step-reveal：窗口重叠 / 倒置 / 越界 / 标记出窗都在形状关被当场拦下并给修法', () => {
  const base = {
    type: 'step-reveal',
    ...BASE,
    data: { generator: 'uptrend', seed: 42, bars: 60 },
  }
  const overlap = rejectsOf({
    ...base,
    steps: [
      { title: '第一段', fromIdx: 0, toIdx: 19, conclusion: '重心上移' },
      { title: '第二段', fromIdx: 19, toIdx: 39, conclusion: '趋势延续' },
    ],
    finalConclusion: '趋势完整成立',
  })
  assert.ok(overlap.some((m) => m.includes('steps.1.fromIdx') && m.includes('重叠')), overlap.join(' | '))

  const inverted = rejectsOf({
    ...base,
    steps: [
      { title: '第一段', fromIdx: 25, toIdx: 20, conclusion: '重心上移' },
      { title: '第二段', fromIdx: 30, toIdx: 39, conclusion: '趋势延续' },
    ],
    finalConclusion: '趋势完整成立',
  })
  assert.ok(inverted.some((m) => m.includes('steps.0.fromIdx') && m.includes('倒置')), inverted.join(' | '))

  const outOfRange = rejectsOf({
    ...base,
    steps: [
      { title: '第一段', fromIdx: 0, toIdx: 19, markers: [{ idx: 25, label: '越界标记' }], conclusion: '重心上移' },
      { title: '第二段', fromIdx: 20, toIdx: 60, conclusion: '趋势延续' },
    ],
    finalConclusion: '趋势完整成立',
  })
  assert.ok(outOfRange.some((m) => m.includes('steps.0.markers.0.idx') && m.includes('不在本步窗口')), outOfRange.join(' | '))
  assert.ok(outOfRange.some((m) => m.includes('steps.1.toIdx') && m.includes('越界')), outOfRange.join(' | '))
})

const CALC_OK = {
  type: 'calc-trainer',
  ...BASE,
  formula: 'position-size',
  inputs: { accountEquity: 100000, riskPerTradePct: 1, entryPrice: 25.6, stopPrice: 24.2 },
  examples: [
    {
      inputs: { accountEquity: 100000, riskPerTradePct: 1, entryPrice: 25.6, stopPrice: 24.2 },
      answer: 714,
    },
  ],
}

test('calc-trainer：自造参数名在形状关被拒（strict 参数字段）', () => {
  const parsed = widgetDraft.safeParse({
    ...CALC_OK,
    inputs: { account: 100000, riskPct: 1, entry: 25.6, stop: 24.2 },
    examples: [
      {
        inputs: { account: 100000, riskPct: 1, entry: 25.6, stop: 24.2 },
        answer: 714,
      },
    ],
  })
  assert.equal(parsed.success, false, '自造参数名必须被形状关拒绝')
  assert.ok(
    parsed.error!.issues.some((issue) => issue.code === 'unrecognized_keys'),
    JSON.stringify(parsed.error!.issues),
  )
})

test('calc-trainer：answer 与公式复算不一致 / 跨字段约束不成立 → 形状关当场拒绝并给修法', () => {
  const wrongAnswer = rejectsOf({
    ...CALC_OK,
    examples: [
      {
        inputs: { accountEquity: 100000, riskPerTradePct: 1, entryPrice: 25.6, stopPrice: 24.2 },
        answer: 700,
      },
    ],
  })
  assert.ok(wrongAnswer.some((m) => m.includes('examples.0.answer') && m.includes('复算得 714')), wrongAnswer.join(' | '))

  const badCross = rejectsOf({
    ...CALC_OK,
    inputs: { accountEquity: 100000, riskPerTradePct: 1, entryPrice: 24.2, stopPrice: 25.6 },
  })
  assert.ok(badCross.some((m) => m.includes('entryPrice > stopPrice > 0')), badCross.join(' | '))
})

test('calc-trainer：合法范文过形状关；未知 formula 被拒', () => {
  assert.equal(widgetDraft.safeParse(CALC_OK).success, true)
  const unknownFormula = widgetDraft.safeParse({ ...CALC_OK, formula: 'kelly' })
  assert.equal(unknownFormula.success, false, 'formula 只能三选一')
})

test('branching-scenario：optimalPath 起点 / 相邻连通 / 终点选项都在形状关核验', () => {
  const notFromEntry = rejectsOf(branching({ optimalPath: ['n2'] }))
  assert.ok(notFromEntry.some((m) => m.includes('等于 entryId')), notFromEntry.join(' | '))

  const disconnected = rejectsOf(
    branching({
      optimalPath: ['n1', 'n2'],
      nodes: [
        {
          id: 'n1',
          prompt: '怎么办？',
          options: [{ label: '先观望', next: null, feedback: 'x' }],
        },
        { id: 'n2', prompt: '怎么办？', options: [{ label: '离场', next: null, feedback: 'x' }] },
      ],
    }),
  )
  assert.ok(disconnected.some((m) => m.includes('optimalPath.1') && m.includes('断开')), disconnected.join(' | '))

  const noTerminal = rejectsOf(
    branching({
      optimalPath: ['n1', 'n2'],
      nodes: [
        {
          id: 'n1',
          prompt: '怎么办？',
          options: [
            { label: '去二', next: 'n2', feedback: 'x' },
            { label: '终点', next: null, feedback: 'x' },
          ],
        },
        {
          id: 'n2',
          prompt: '怎么办？',
          options: [{ label: '绕回', next: 'n1', feedback: 'x' }],
        },
      ],
    }),
  )
  assert.ok(noTerminal.some((m) => m.includes('终点选项')), noTerminal.join(' | '))
})

test('kline-annotator：锚点顺序与越界在形状关被拒，合法锚点通过', () => {
  const base = {
    type: 'kline-annotator',
    ...BASE,
    data: { generator: 'uptrend', seed: 42, bars: 60 },
    task: '画出这段上升趋势线',
    explain: '两个锚点取轨迹下沿的有效低点，收盘不破线。',
  }
  assert.equal(
    widgetDraft.safeParse({ ...base, solution: { trendline: { startIdx: 0, endIdx: 19 } } }).success,
    true,
  )
  const same = rejectsOf({ ...base, solution: { trendline: { startIdx: 5, endIdx: 5 } } })
  assert.ok(same.some((m) => m.includes('无法确定直线')), same.join(' | '))
  const reversed = rejectsOf({ ...base, solution: { trendline: { startIdx: 12, endIdx: 8 } } })
  assert.ok(reversed.some((m) => m.includes('startIdx < endIdx')), reversed.join(' | '))
  const oob = rejectsOf({ ...base, solution: { trendline: { startIdx: 0, endIdx: 60 } } })
  assert.ok(oob.some((m) => m.includes('越界') && m.includes('60')), oob.join(' | '))
})
