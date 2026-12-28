import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ASSERTION_RULES,
  CALC_FORMULAS,
  batchWidgetDraftList,
  calcFormulaRuleText,
} from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { validateDsl } from '../content/textbook/validator'
import { proveAssertions, type WidgetAssertionDeps } from '../content/widgets/assertions'
import { materializeWidget } from '../content/widgets/materialize'
import { buildSectionTools, SectionRunContext, WRITE_WIDGETS_DESCRIPTION } from './tools'
import {
  BRANCHING_SCENARIO_EXAMPLE_JSON,
  CALC_TRAINER_EXAMPLE_JSON,
  KLINE_ANNOTATOR_EXAMPLE_JSON,
  SECTION_DRAFT_ANNOTATION_EXAMPLE,
  SECTION_DRAFT_BLOCK_ANTI_EXAMPLE,
  SECTION_DRAFT_BOARD_EXAMPLE,
  SECTION_DRAFT_JSON_BLOCK_EXAMPLE,
  STEP_REVEAL_EXAMPLE_JSON,
} from './widget-examples'

/**
 * 范文与校验同源（arch/06 §9）：工具描述里的范文必须永远合规——
 * 过草稿契约、物化成 spec、必带断言全绿、且确实写在 write_widgets 描述里。
 * 契约或断言一变，这里先红，范文必跟着变，描述永不失配。
 * （生产实案 2026-12：描述无形状指引，模型把终点写成字符串 "null"，
 * 三次自纠脱靶、两节挂起——范文就是那次事故的形状指引。另一轮实案
 * step-reveal 窗口重叠 / calc-trainer 自造参数名 / optimalPath 断边同样是
 * 形状指引缺席的后果，各配一份过检范文；正文容器块正反例过真实校验器。）
 */

const EMPTY_DEPS: WidgetAssertionDeps = {
  terms: [],
  units: new Map(),
  figureIds: new Set(),
  barsByCode: new Map(),
}

const WIDGET_EXAMPLES = [
  { label: 'branching-scenario', json: BRANCHING_SCENARIO_EXAMPLE_JSON, proofs: 4 },
  { label: 'step-reveal', json: STEP_REVEAL_EXAMPLE_JSON, proofs: 2 },
  { label: 'calc-trainer', json: CALC_TRAINER_EXAMPLE_JSON, proofs: 2 },
  { label: 'kline-annotator', json: KLINE_ANNOTATOR_EXAMPLE_JSON, proofs: 3 },
] as const

for (const example of WIDGET_EXAMPLES) {
  test(`${example.label} 范文：过草稿契约 + 断言全绿 + 进了工具描述`, () => {
    const draft = JSON.parse(example.json)

    const parsed = batchWidgetDraftList.safeParse({ widgets: [draft] })
    assert.ok(parsed.success, `范文不合草稿契约：${JSON.stringify(parsed.error?.issues)}`)

    const materialized = materializeWidget(draft)
    assert.ok(materialized.spec, `范文物化失败：${JSON.stringify(materialized.issues)}`)

    // 四个范例类别的必带断言都只看确定性生成数据，不依赖课程数据——空依赖即可全绿。
    const proven = proveAssertions(materialized.spec, EMPTY_DEPS)
    assert.deepEqual(proven.issues, [], `范文断言不成立：${JSON.stringify(proven.issues)}`)
    assert.equal(proven.proofs.length, example.proofs)

    assert.ok(
      WRITE_WIDGETS_DESCRIPTION.includes(example.json),
      '范文没有进 write_widgets 描述——模型看不见的指引等于不存在',
    )
  })
}

test('write_widgets 描述里的规则文案与契约同源（断言规则与公式规则不两处手写）', () => {
  for (const name of ['markersInRange', 'optimalPathReachable', 'trendlineTouches', 'slopeRange', 'noBreakBelow'] as const) {
    assert.ok(WRITE_WIDGETS_DESCRIPTION.includes(ASSERTION_RULES[name]), `描述缺 ${name} 规则文案`)
  }
  for (const formula of CALC_FORMULAS) {
    assert.ok(WRITE_WIDGETS_DESCRIPTION.includes(calcFormulaRuleText(formula)), `描述缺公式 ${formula} 规则文案`)
  }
})

const DSL_DEPS = {
  figureIds: new Set<string>(),
  units: new Map([['su_0123456789abcdef', { assetId: 'ast_0123456789abcdef', startMs: 0, endMs: 300_000 }]]),
  stockCodes: new Set(['600519']),
  terms: ['趋势'],
  caseWindows: new Map([['600519', { from: '2024-01-02', to: '2024-03-01' }]]),
  tradingDays: new Map([['600519', new Set(['2024-01-05'])]]),
  replayCodes: new Map<string, number>(),
  labKeys: new Map<string, number>(),
}

test('write_section_draft 正例：JSON 块 / annotation / board 范文过真实 DSL 校验器且进了描述', () => {
  const ctx = new SectionRunContext({
    section: { course_id: 'c1', section_id: 'n1' } as never,
    jobId: 'j1',
  })
  const tool = buildSectionTools(ctx).find((item) => item.name === 'write_section_draft')
  assert.ok(tool)
  const description = tool.description

  for (const [label, snippet] of [
    ['json-block', SECTION_DRAFT_JSON_BLOCK_EXAMPLE],
    ['annotation', SECTION_DRAFT_ANNOTATION_EXAMPLE],
    ['board', SECTION_DRAFT_BOARD_EXAMPLE],
  ] as const) {
    const issues = validateDsl(parseDsl(snippet), DSL_DEPS)
    assert.deepEqual(issues, [], `${label} 正例不过校验器：${JSON.stringify(issues)}`)
    assert.ok(description.includes(snippet), `${label} 正例没有进 write_section_draft 描述`)
  }

  assert.ok(description.includes(SECTION_DRAFT_BLOCK_ANTI_EXAMPLE), '反例没有进描述')
  const antiIssues = validateDsl(parseDsl(SECTION_DRAFT_BLOCK_ANTI_EXAMPLE), DSL_DEPS)
  assert.ok(
    antiIssues.some((issue) => issue.message.includes('body 不是合法 JSON')),
    `反例应被拒（JSON 写在指令行上）：${JSON.stringify(antiIssues)}`,
  )
  assert.ok(
    antiIssues.some((issue) => issue.message.includes(':::board 正文须 1~500 字')),
    `反例应被拒（:::board 空正文）：${JSON.stringify(antiIssues)}`,
  )
})

test('引用门卫经工具层到达模型：坏样本在工具调用当场被拒，批语带字段定位与修法', async () => {
  const ctx = new SectionRunContext({
    section: { course_id: 'c1', section_id: 'n1' } as never,
    jobId: 'j1',
  })
  // 本用例只验形状关：取消检查要查库，直接判「未取消」。
  ctx.cancelled = async () => false
  const tool = buildSectionTools(ctx).find((item) => item.name === 'write_widgets')
  assert.ok(tool)
  const bad = {
    widgets: [
      {
        type: 'branching-scenario',
        citations: ['su_0123456789abcdef'],
        assertions: { graphAcyclic: true },
        scenario: 'x',
        entryId: 'n1',
        optimalPath: ['n1'],
        nodes: [
          { id: 'n1', prompt: 'x', options: [{ label: 'x', next: '/', feedback: 'x' }] },
          { id: 'n2', prompt: 'x', options: [{ label: 'x', next: null, feedback: 'x' }] },
        ],
      },
    ],
  }
  // 形状关落在工具 func 内：拒绝照常发 on_tool_start/end、计入熔断，模型拿到的是
  // 字段级中文诊断——不再是零回调的 ToolInputParsingException + 入参全量回显。
  const events: string[] = []
  const result = await tool.invoke({ product: bad }, {
    callbacks: [
      {
        handleToolStart() { events.push('start') },
        handleToolEnd() { events.push('end') },
      },
    ],
  })
  assert.deepEqual(events, ['start', 'end'])
  const message = String(result)
  assert.match(message, /^REJECTED: /)
  assert.match(message, /不是本课件已定义的节点 id/)
  assert.match(message, /JSON null/)
  assert.match(message, /widgets\[0\]\.nodes\[0\]\.options\[0\]\.next/)
  assert.doesNotMatch(message, /有环/)
})
