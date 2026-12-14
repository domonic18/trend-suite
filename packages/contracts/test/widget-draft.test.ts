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
