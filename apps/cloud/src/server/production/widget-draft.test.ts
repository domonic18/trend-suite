import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod/v4'
import {
  ASSERTION_RULES,
  CALC_FORMULAS,
  CALC_FORMULA_META,
  applicableAssertions,
  widgetSpec,
} from '@trend-suite/contracts'
import { buildSectionTools, SectionRunContext } from './tools'
import type { SectionRow } from './repo'

/**
 * 课件工具的产物形状（arch/06 §8，原第 5/7 步验收）：
 * 端到端实测暴露——草稿 schema 原本把 assertions 当自由键值对，模型看不见
 * `cardCount` 要 `{min,max}`，就把 cardCount 写成字符串 `"3-5"`，服务端复检拒绝。
 *
 * 修法：每类课件的断言表展开成「该类适用的断言 + 参数形状」（契约包单一真相源），
 * 于是**模型看得见**——这里断言的是「模型收到的那份 JSON schema」。
 * 回放与其余课件在节级拆成两个工具（write_replay_widget / write_widgets），
 * 类型关前移到工具 schema：写错类型在工具调用当场被拒，错误随工具结果回给模型自纠。
 */

const SECTION: SectionRow = {
  id: 'sec_test',
  course_id: 'crs_test',
  section_id: '1-1',
  title: '趋势的定义',
  sort_order: 0,
  status: 'pending',
  run_status: 'pending',
  run_attempts: 0,
  run_last_error: null,
  run_heartbeat_at: null,
  placeholder: {},
  body_status: 'none',
  body_format: 'dsl',
  design: null,
  quality: null,
  created_at: new Date(),
  updated_at: new Date(),
}

function widgetTool(name: 'write_widgets' | 'write_replay_widget') {
  const ctx = new SectionRunContext({ section: SECTION, jobId: 'job_test' })
  const tool = buildSectionTools(ctx).find((item) => item.name === name)
  assert.ok(tool, `${name} 在节工具集里`)
  return tool!
}

/** 模型收到的 parameters 就是通道 put 上 wire 的那份：本仓 zod 直转（保住 describe）。 */
function toolJsonSchema(name: 'write_widgets' | 'write_replay_widget'): string {
  return JSON.stringify(
    z.toJSONSchema(widgetTool(name).schema as z.ZodType, { unrepresentable: 'any' }),
  )
}

/** 在 JSON schema 里按键名深搜（anyOf 展开后的结构）。 */
function findByKey(node: unknown, key: string): unknown {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findByKey(item, key)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>
    if (key in record) return record[key]
    for (const value of Object.values(record)) {
      const found = findByKey(value, key)
      if (found !== undefined) return found
    }
  }
  return undefined
}

test('模型看到的工具 schema 里含断言名与参数形状', () => {
  const schema = toolJsonSchema('write_widgets')
  assert.ok(schema.includes('cardCount'), 'cardCount 在 schema 里')
  assert.ok(schema.includes('termsInConcepts'), 'termsInConcepts 在 schema 里')
  assert.ok(schema.includes('answerUnique'), 'answerUnique 在 schema 里')

  // cardCount 的参数是对象且有 min/max——模型看得见要给两个数。
  const cardCount = findByKey(JSON.parse(schema), 'cardCount')
  assert.ok(cardCount, 'cardCount 在 schema 里是个对象')
  const properties = (cardCount as { properties?: Record<string, unknown> }).properties
  assert.ok(properties && 'min' in properties && 'max' in properties, 'cardCount 有 min/max')
  // 断言表不该退化成自由键值对。
  assert.ok(!schema.includes('"additionalProperties":true'), 'assertions 不该退化成自由键值对')
})

test('第一步层就拒掉形状错的断言参数（cardCount 写成字符串）', () => {
  const schema = widgetTool('write_widgets').schema as {
    safeParse: (v: unknown) => { success: boolean }
  }

  const cards = [
    { front: '趋势是什么？', back: '价格的运行方向', conceptRef: '趋势' },
    { front: '级别是什么？', back: '时间尺度', conceptRef: '级别' },
    { front: '回撤是什么？', back: '回落幅度', conceptRef: '趋势' },
  ]

  const bad = schema.safeParse({
    product: {
      widgets: [
        {
          type: 'flashcards',
          citations: ['su_0123456789abcdef'],
          assertions: { cardCount: '3-5' },
          cards,
        },
      ],
    },
  })
  assert.equal(bad.success, false, 'cardCount 是字符串 → 第一层就拒')

  const notApplicable = schema.safeParse({
    product: {
      widgets: [
        {
          type: 'mcq-quiz',
          citations: ['su_0123456789abcdef'],
          assertions: { cardCount: { min: 3, max: 20 } },
          question: '判断趋势延续的首要依据是什么？',
          options: [
            { id: 'a', label: '高点与低点依次抬升', explain: '结构高低点同步抬升，方向向上' },
            { id: 'b', label: '单根 K 线涨跌', explain: '单根 K 线不构成方向证据' },
          ],
          answerId: 'a',
          conceptRefs: ['趋势'],
        },
      ],
    },
  })
  assert.equal(notApplicable.success, false, 'mcq-quiz 不适用 cardCount → 第一层就拒')

  const ok = schema.safeParse({
    product: {
      widgets: [
        {
          type: 'flashcards',
          citations: ['su_0123456789abcdef'],
          assertions: { termsInConcepts: true, cardCount: { min: 3, max: 20 } },
          cards,
        },
      ],
    },
  })
  assert.equal(ok.success, true, '形状对就过')
})

// 生产实案（预发/生产实测）：回放曾混进通用课件清单，模型写了 kline-annotator
// 第一层照常放行，复检连拒转人工。节级拆工具后类型关在 schema 里收口——
// write_replay_widget 只收 bar-replay-decision，write_widgets 拒收回放类。
const REPLAY_DRAFT = {
  type: 'bar-replay-decision',
  citations: ['su_0123456789abcdef'],
  assertions: {},
  code: '600519',
  window: { from: '2024-01-02', to: '2024-03-01' },
  annotations: [
    { unitId: 'su_0123456789abcdef', atMs: 1000, kind: 'structure', d: '2024-01-05', label: '放量上攻' },
  ],
  decisions: [
    {
      atDate: '2024-01-03',
      question: '这一根之后趋势延续还是反转？',
      options: [
        { label: '延续', explain: '重心继续上移，沿原方向看' },
        { label: '反转', explain: '尚未出现高低点序列逆转的信号' },
      ],
      correct: '延续',
      revealText: '趋势延续，重心继续上移。',
      unitId: 'su_0123456789abcdef',
      atMs: 1000,
    },
  ],
}

const WRONG_TYPE_DRAFT = {
  type: 'kline-annotator',
  citations: ['su_0123456789abcdef'],
  assertions: {},
  data: { generator: 'uptrend', seed: 1, bars: 40 },
  task: '标注趋势线',
  solution: { trendline: { startIdx: 0, endIdx: 5 } },
}

function safeParseTool(
  name: 'write_widgets' | 'write_replay_widget',
  product: unknown,
): { success: boolean } {
  const schema = widgetTool(name).schema as { safeParse: (v: unknown) => { success: boolean } }
  return schema.safeParse({ product })
}

test('类型关前移：回放工具只收 bar-replay-decision，其余课件工具拒收回放类', () => {
  assert.equal(
    safeParseTool('write_replay_widget', { widgets: [REPLAY_DRAFT] }).success,
    true,
    '回放工具收 bar-replay-decision',
  )
  assert.equal(
    safeParseTool('write_replay_widget', { widgets: [WRONG_TYPE_DRAFT] }).success,
    false,
    '回放工具写 kline-annotator → 第一层就拒',
  )
  assert.equal(
    safeParseTool('write_widgets', { widgets: [REPLAY_DRAFT] }).success,
    false,
    'write_widgets 写 bar-replay-decision → 第一层就拒',
  )
})

test('契约即文档：模型 schema 里看得见 calc-trainer 参数名 / 公式规则 / 断言规则文案', () => {
  const schema = toolJsonSchema('write_widgets')
  // JSON 文本里的描述是转义后的形态（规则文案含引号时比对转义形式）。
  const escaped = (text: string): string => JSON.stringify(text).slice(1, -1)

  // calc-trainer 按 formula 判别联合：每条公式的参数名直接展开成字段。
  for (const key of ['accountEquity', 'riskPerTradePct', 'entryPrice', 'stopPrice', 'targetPrice', 'drawdownPct']) {
    assert.ok(schema.includes(`"${key}"`), `schema 里看得见参数名 ${key}`)
  }
  for (const formula of CALC_FORMULAS) {
    const meta = CALC_FORMULA_META[formula]
    assert.ok(schema.includes(escaped(meta.formulaText)), `schema 里带 ${formula} 的算式`)
    assert.ok(schema.includes(escaped(meta.crossRule)), `schema 里带 ${formula} 的跨字段约束`)
  }

  // 每类批处理课件的每条适用断言，规则文案都进了模型可见的 schema（assertions[].describe）。
  const batchTypes = [
    'kline-annotator',
    'pattern-quiz',
    'mcq-quiz',
    'step-reveal',
    'calc-trainer',
    'flashcards',
    'checklist',
    'timeline-explorer',
    'image-juxtaposition',
    'branching-scenario',
  ] as const
  for (const type of batchTypes) {
    for (const name of applicableAssertions(type)) {
      assert.ok(schema.includes(escaped(ASSERTION_RULES[name])), `${type} 的 ${name} 规则文案缺失`)
    }
  }

  // 回放工具同样带自己的断言规则文案。
  const replaySchema = toolJsonSchema('write_replay_widget')
  for (const name of applicableAssertions('bar-replay-decision')) {
    assert.ok(replaySchema.includes(escaped(ASSERTION_RULES[name])), `bar-replay-decision 的 ${name} 规则文案缺失`)
  }
})

async function invokeWidgets(product: unknown): Promise<{ message: string; ctx: SectionRunContext }> {
  const ctx = new SectionRunContext({ section: SECTION, jobId: 'job_test' })
  ctx.cancelled = async () => false
  const tool = buildSectionTools(ctx).find((item) => item.name === 'write_widgets')
  assert.ok(tool)
  const message = String(await tool.invoke({ product }))
  return { message, ctx }
}

test('形状关前移经工具层到达模型：calc 自造参数名 / calc 答案错 / step-reveal 窗口重叠都当场被拒', async () => {
  const calcBadKey = await invokeWidgets({
    widgets: [
      {
        type: 'calc-trainer',
        citations: ['su_0123456789abcdef'],
        formula: 'position-size',
        inputs: { account: 100000, riskPct: 1, entry: 25.6, stop: 24.2 },
        examples: [
          { inputs: { account: 100000, riskPct: 1, entry: 25.6, stop: 24.2 }, answer: 714 },
        ],
      },
    ],
  })
  assert.match(calcBadKey.message, /^REJECTED: 参数格式错误：/)
  assert.match(calcBadKey.message, /widgets\[0\]\.inputs\.accountEquity：缺少必填字段/)
  assert.match(calcBadKey.message, /widgets\[0\]\.inputs：包含未定义字段 account、riskPct、entry、stop/)
  assert.equal(calcBadKey.ctx.fatalReason, null)

  const calcWrongAnswer = await invokeWidgets({
    widgets: [
      {
        type: 'calc-trainer',
        citations: ['su_0123456789abcdef'],
        formula: 'position-size',
        inputs: { accountEquity: 100000, riskPerTradePct: 1, entryPrice: 25.6, stopPrice: 24.2 },
        examples: [
          {
            inputs: { accountEquity: 100000, riskPerTradePct: 1, entryPrice: 25.6, stopPrice: 24.2 },
            answer: 700,
          },
        ],
      },
    ],
  })
  assert.match(calcWrongAnswer.message, /widgets\[0\]\.examples\[0\]\.answer：第 1 个示例按 position-size 复算得 714/)

  const stepOverlap = await invokeWidgets({
    widgets: [
      {
        type: 'step-reveal',
        citations: ['su_0123456789abcdef'],
        data: { generator: 'uptrend', seed: 42, bars: 60 },
        steps: [
          { title: '第一段', fromIdx: 0, toIdx: 19, conclusion: '重心上移' },
          { title: '第二段', fromIdx: 19, toIdx: 39, conclusion: '趋势延续' },
        ],
        finalConclusion: '趋势完整成立',
      },
    ],
  })
  assert.match(stepOverlap.message, /widgets\[0\]\.steps\[1\]\.fromIdx：第 2 步窗口与前一步重叠或不单调/)
  assert.match(stepOverlap.message, /后一步的 fromIdx 必须大于前一步的 toIdx/)
})

test('形状关前移：branching optimalPath 断边 / formula 非法值同样带字段定位的修法', async () => {
  const disconnected = await invokeWidgets({
    widgets: [
      {
        type: 'branching-scenario',
        citations: ['su_0123456789abcdef'],
        scenario: 'x',
        entryId: 'n1',
        optimalPath: ['n1', 'n2'],
        nodes: [
          { id: 'n1', prompt: 'x', options: [{ label: 'x', next: null, feedback: 'x' }] },
          { id: 'n2', prompt: 'x', options: [{ label: 'x', next: null, feedback: 'x' }] },
        ],
      },
    ],
  })
  assert.match(disconnected.message, /widgets\[0\]\.optimalPath\[1\]：最优路径在 n1→n2 处断开/)

  const badFormula = await invokeWidgets({
    widgets: [
      {
        type: 'calc-trainer',
        citations: ['su_0123456789abcdef'],
        formula: 'kelly',
        inputs: { drawdownPct: 20 },
        examples: [{ inputs: { drawdownPct: 20 }, answer: 25 }],
      },
    ],
  })
  assert.match(badFormula.message, /widgets\[0\]\.formula：取值不合法（formula 只能是工具 schema 里列出的值之一），实际收到 "kelly"/)
})

test('第四迭代讲为什么：回放选项与 kline-annotator 必带 explain，旧 spec 无 explain/ma 照常解析', () => {
  const replayNoExplain = {
    ...REPLAY_DRAFT,
    decisions: REPLAY_DRAFT.decisions.map((decision) => ({
      ...decision,
      options: decision.options.map((option) => ({ label: option.label })),
    })),
  }
  assert.equal(
    safeParseTool('write_replay_widget', { widgets: [replayNoExplain] }).success,
    false,
    '回放选项缺 explain → 第一层就拒',
  )

  const klineNoExplain = {
    type: 'kline-annotator',
    citations: ['su_0123456789abcdef'],
    data: { generator: 'uptrend', seed: 42, bars: 60 },
    task: '画出这段上升趋势线',
    solution: { trendline: { startIdx: 0, endIdx: 19 } },
  }
  assert.equal(
    safeParseTool('write_widgets', { widgets: [klineNoExplain] }).success,
    false,
    'kline-annotator 缺 explain → 第一层就拒',
  )
  assert.equal(
    safeParseTool('write_widgets', {
      widgets: [{ ...klineNoExplain, explain: '两个锚点取轨迹下沿的有效低点，收盘不破线。' }],
    }).success,
    true,
    '带 explain 即过',
  )

  const legacyReplay = widgetSpec.safeParse({
    type: 'bar-replay-decision',
    specVersion: 1,
    citations: ['su_0123456789abcdef'],
    assertions: {},
    code: '600519',
    window: { from: '2023-01-01', to: '2023-12-31' },
    annotations: [
      { unitId: 'su_0123456789abcdef', atMs: 30000, kind: 'structure', d: '2023-06-02', label: '抬升的高点' },
    ],
    decisions: [
      {
        atDate: '2023-05-05',
        question: '趋势是延续还是反转？',
        options: [{ label: '延续' }, { label: '反转' }],
        correct: '延续',
        revealText: '后市重心继续上移，趋势被验证。',
        unitId: 'su_0123456789abcdef',
        atMs: 30000,
      },
    ],
  })
  assert.equal(legacyReplay.success, true, '旧回放 spec 无 explain / ma 照常解析')

  const legacyKline = widgetSpec.safeParse({
    type: 'kline-annotator',
    specVersion: 1,
    citations: ['su_0123456789abcdef'],
    assertions: {},
    data: { generator: 'uptrend', seed: 42, bars: 60 },
    task: '画出这段上升趋势线',
    solution: { trendline: { startIdx: 0, endIdx: 19 } },
  })
  assert.equal(legacyKline.success, true, '旧 kline-annotator spec 无 explain 照常解析')
})
