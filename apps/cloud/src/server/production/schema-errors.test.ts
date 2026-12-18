import { test } from 'node:test'
import assert from 'node:assert/strict'
import { convertToOpenAITool } from '@langchain/core/utils/function_calling'
import { atr, classifyShape, generateBars } from '@trend-suite/contracts'
import { z } from 'zod/v4'
import { evidenceTools, ma60Series } from './evidence'
import { MAX_TOOL_REJECTS } from './limits'
import { coerceToSchema, collectSchemaIssues, formatSchemaError, formatSchemaIssues, nearestId } from './schema-errors'
import { buildSectionTools, SectionRunContext } from './tools'

/**
 * 形状关落在工具 func 内（arch/05 §7）：生产取证（2026-12-13 两轮撞满 45min 墙钟）
 * 发现 DynamicStructuredTool 的 schema 校验发生在 handleToolStart 之前——失败零回调、
 * 熔断计数不到、入参 JSON 全量回显进上下文。createDeferredTool 把校验延迟到 func，
 * 这里钉死三件事：回调照发、拒绝计数照走、诊断只给字段级定位。
 */

/** 本文件不连库：取消检查直接判「未取消」（真实检查要查 pipeline_jobs）。 */
function dbFreeContext(): SectionRunContext {
  const ctx = new SectionRunContext({
    section: { course_id: 'c1', section_id: 'n1' } as never,
    jobId: 'j1',
  })
  ctx.cancelled = async () => false
  return ctx
}

function toolOf(ctx: SectionRunContext, name: string) {
  const tool = buildSectionTools(ctx).find((item) => item.name === name)
  assert.ok(tool, `缺工具 ${name}`)
  return tool
}

test('schema 不过：照常发 on_tool_start/end，回 REJECTED 字段级诊断', async () => {
  const ctx = dbFreeContext()
  const tool = toolOf(ctx, 'write_figure_spec')
  const events: string[] = []
  const result = await tool.invoke(
    { product: { figures: { wrong: [{ kind: 'generated', caption: 'x', prompt: 'p' }] } } },
    {
      callbacks: [
        {
          handleToolStart() { events.push('start') },
          handleToolEnd() { events.push('end') },
        },
      ],
    },
  )
  assert.deepEqual(events, ['start', 'end'])
  assert.match(String(result), /^REJECTED: 参数格式错误：figures：应为 JSON 数组 \[\.\.\.\]/)
})

test('形状失败计入三连拒熔断：同工具累计 MAX_TOOL_REJECTS 次返回 FATAL 并置 fatalReason', async () => {
  const ctx = dbFreeContext()
  const tool = toolOf(ctx, 'write_figure_spec')
  for (let attempt = 1; attempt < MAX_TOOL_REJECTS; attempt++) {
    assert.match(String(await tool.invoke({ product: { figures: [] } })), /^REJECTED: /)
    assert.equal(ctx.fatalReason, null)
  }
  assert.match(String(await tool.invoke({ product: { figures: [] } })), /^FATAL: /)
  assert.ok(ctx.fatalReason)
})

test('对外暴露的仍是完整 schema：safeParse / JSON Schema / 模型可见 parameters 照常', () => {
  const tool = toolOf(dbFreeContext(), 'write_figure_spec')
  const schema = tool.schema as z.ZodType
  assert.equal(schema.safeParse({ product: { figures: [] } }).success, false)
  const jsonSchema = z.toJSONSchema(schema, { unrepresentable: 'any' }) as {
    properties?: Record<string, unknown>
  }
  assert.ok(jsonSchema.properties?.product)
  const converted = convertToOpenAITool(tool as never) as {
    function: { parameters: { properties?: Record<string, unknown> } }
  }
  assert.ok(converted.function.parameters.properties?.product)
})

test('诊断只回字段级定位，绝不回显入参正文', async () => {
  const tool = toolOf(dbFreeContext(), 'write_section_draft')
  const body = '正文内容'.repeat(30)
  const result = String(await tool.invoke({ product: { markdown: body } }))
  assert.match(result, /^REJECTED: 参数格式错误：markdown：文本长度至少 200 字/)
  assert.ok(!result.includes('正文内容'))
})

test('常见格式病的诊断直接给修法：非法布尔串 / 未知判别值 / 非数字秒数 / 日期与代码位数', async () => {
  const widgets = toolOf(dbFreeContext(), 'write_widgets')
  const booleanAsString = String(
    await widgets.invoke({
      product: {
        widgets: [
          {
            type: 'mcq-quiz',
            citations: ['su_0123456789abcdef'],
            assertions: { answerUnique: 'yes' },
            question: 'q',
            conceptRefs: ['趋势'],
            options: [
              { id: 'a', label: 'x', explain: '依据甲' },
              { id: 'b', label: 'y', explain: '依据乙' },
            ],
            answerId: 'a',
          },
        ],
      },
    }),
  )
  assert.match(booleanAsString, /widgets\[0\]\.assertions\.answerUnique：应为 JSON 布尔值 true，收到字符串 "yes"——请去掉引号/)

  const unknownType = String(
    await toolOf(dbFreeContext(), 'write_widgets').invoke({
      product: { widgets: [{ type: 'pie-chart', citations: ['su_0123456789abcdef'] }] },
    }),
  )
  assert.match(unknownType, /widgets\[0\]\.type：取值不合法（type 只能是工具 schema 里列出的值之一），实际收到 "pie-chart"/)

  const secHint = String(
    await toolOf(dbFreeContext(), 'write_figure_spec').invoke({
      product: { figures: [{ kind: 'keyframe', unitId: 'su_0123456789abcdef', caption: 'x', secHint: '12s' }] },
    }),
  )
  assert.match(secHint, /secHint：应为数字，收到字符串 "12s"——请去掉引号（secHint 单位为秒，非毫秒，且须为非负整数）/)

  const stocks = String(
    await toolOf(dbFreeContext(), 'write_case_stocks').invoke({
      product: {
        stocks: [
          { code: '600519', name: 'x', exchange: 'SH', period: '1d', windowStart: '2024-01-01', windowEnd: '2024/01/02', events: [] },
          { code: '60051', name: 'y', exchange: 'SZ', period: '1d', windowStart: '2024-01-01', windowEnd: '2024-01-02', events: [] },
        ],
      },
    }),
  )
  assert.match(stocks, /stocks\[0\]\.windowEnd：日期格式应为 YYYY-MM-DD，实际收到 "2024\/01\/02"/)
  assert.match(stocks, /stocks\[1\]\.code：股票代码应为 6 位数字，实际收到 "60051"/)
})

test('coerceToSchema：无损归一化 MiniMax 协议变形且绝不碰字符串字段（如 6 位股票代码）', () => {
  const figureSchema = toolOf(dbFreeContext(), 'write_figure_spec').schema as z.ZodType
  const rawFigures = {
    product: {
      figures: {
        item: [
          {
            kind: 'diagram',
            caption: '筹码对比',
            template: 'chip-contrast',
            params: {
              title: '密集 vs 发散',
              leftLabel: '密集',
              rightLabel: '发散',
              leftCount: '12',
              rightCount: '8',
            },
          },
          {
            kind: 'diagram',
            caption: '三项指标',
            template: 'stat-inline',
            params: {
              items: { item: [{ label: '胜率', value: '60' }] },
            },
          },
        ],
      },
    },
  }
  const coercedFigures = coerceToSchema(rawFigures, figureSchema)
  assert.equal(coercedFigures.coerced, true)
  const parsedFigures = figureSchema.safeParse(coercedFigures.value)
  assert.equal(parsedFigures.success, true, JSON.stringify(parsedFigures.success ? null : parsedFigures.error.issues))
  const statValue = (
    coercedFigures.value as { product: { figures: { params: { items?: { value: unknown }[] } }[] } }
  ).product.figures[1]?.params.items?.[0]?.value
  assert.equal(statValue, '60', 'string 字段值 "60" 不得被强转成数字')

  const widgetSchema = toolOf(dbFreeContext(), 'write_widgets').schema as z.ZodType
  const rawWidgets = {
    product: {
      widgets: {
        item: [
          {
            type: 'branching-scenario',
            citations: { item: ['su_0123456789abcdef'] },
            assertions: { graphAcyclic: 'true', allPathsTerminate: 'true' },
            scenario: '场景',
            entryId: 'n1',
            optimalPath: { item: ['n1', 'n2'] },
            nodes: {
              item: [
                {
                  id: 'n1',
                  prompt: '问题一',
                  options: { item: [{ label: '去二', next: 'n2', feedback: '好' }] },
                },
                {
                  id: 'n2',
                  prompt: '问题二',
                  options: {
                    item: [
                      { label: '结束A', next: 'null', feedback: '完' },
                      { label: '结束B', next: '', feedback: '完' },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    },
  }
  const coercedWidgets = coerceToSchema(rawWidgets, widgetSchema)
  assert.equal(coercedWidgets.coerced, true)
  const parsedWidgets = widgetSchema.safeParse(coercedWidgets.value)
  assert.equal(parsedWidgets.success, true, JSON.stringify(parsedWidgets.success ? null : parsedWidgets.error.issues))

  const stockSchema = toolOf(dbFreeContext(), 'write_case_stocks').schema as z.ZodType
  const rawStocks = {
    product: {
      stocks: {
        item: [
          { code: '000001', name: '平安银行', exchange: 'SZ', period: '1d', windowStart: '2024-03-01', windowEnd: '2024-06-01', events: { item: [] } },
          { code: '600519', name: '贵州茅台', exchange: 'SH', period: '1d', windowStart: '2024-03-01', windowEnd: '2024-06-01', events: { item: [] } },
        ],
      },
    },
  }
  const coercedStocks = coerceToSchema(rawStocks, stockSchema)
  assert.equal(coercedStocks.coerced, true)
  const parsedStocks = stockSchema.safeParse(coercedStocks.value)
  assert.equal(parsedStocks.success, true)
  const firstCode = (coercedStocks.value as { product: { stocks: { code: unknown }[] } }).product.stocks[0]?.code
  assert.strictEqual(firstCode, '000001', '前导零股票代码必须保持字符串')
})

test('工具调用路径自动归一化并记录 ctx.coercedCount，不消耗拒绝预算', async () => {
  const ctx = dbFreeContext()
  const tool = toolOf(ctx, 'write_case_stocks')
  // 数组包 {"item":[...]} 会先被无损解包，然后只因为 windowEnd 日期非法被拒（不是报数组包装错）。
  const res = String(
    await tool.invoke({
      product: {
        stocks: {
          item: [
            { code: '600519', name: '茅台', exchange: 'SH', period: '1d', windowStart: '2024-03-01', windowEnd: '2024/06/01', events: [] },
            { code: '000001', name: '平安', exchange: 'SZ', period: '1d', windowStart: '2024-03-01', windowEnd: '2024-06-01', events: [] },
          ],
        },
      },
    }),
  )
  assert.equal(ctx.coercedCount, 1)
  assert.match(res, /stocks\[0\]\.windowEnd：日期格式应为 YYYY-MM-DD/)
  assert.doesNotMatch(res, /\{"item":\[\.\.\.\]\}/)
})

test('图示判别联合按模型实际填的分支定位：template 错就列举合法 template', async () => {
  const result = String(
    await toolOf(dbFreeContext(), 'write_figure_spec').invoke({
      product: { figures: [{ kind: 'diagram', template: 'pie', caption: 'x', params: {} }] },
    }),
  )
  assert.match(result, /figures\[0\]\.template：取值只能是 "chip-contrast" \/ "chip-horizontal" \/ "timeline" \/ "stat-inline"，实际收到 "pie"/)
})

test('preview_kline：确定性复算 K 线（shape / atr / 0.5×atr 容差 / 逐根序列），与生成器同源', async () => {
  const tool = evidenceTools('c1', 'n1', dbFreeContext()).find((item) => item.name === 'preview_kline')
  assert.ok(tool, '证据工具集含 preview_kline')
  const raw = String(await tool.invoke({ generator: 'uptrend', seed: 42, bars: 30 }))
  const preview = JSON.parse(raw) as {
    generator: string
    seed: number
    bars: number
    shape: string
    atr: number
    breakTolerance: number
    series: { idx: number; c: number; h: number; l: number }[]
  }
  const bars = generateBars('uptrend', 42, 30)
  assert.equal(preview.shape, classifyShape(bars))
  assert.equal(preview.series.length, 30)
  assert.equal(preview.series[0]?.idx, 0)
  assert.equal(preview.series[29]?.c, bars[29]?.c)
  assert.equal(preview.series[29]?.h, bars[29]?.h)
  assert.equal(preview.series[29]?.l, bars[29]?.l)
  assert.equal(preview.breakTolerance, Math.round(0.5 * atr(bars) * 10_000) / 10_000)
  assert.equal(String(await tool.invoke({ generator: 'uptrend', seed: 42, bars: 30 })), raw, '同入参必得同结果')
  assert.match(String(await tool.invoke({ generator: 'pie', seed: 1, bars: 30 })), /^REJECTED: /)
})

test('preview_case_bars：入参形状不过当场 REJECTED（不触库）', async () => {
  const find = (ctx: SectionRunContext) =>
    evidenceTools('c1', 'n1', ctx).find((item) => item.name === 'preview_case_bars')
  assert.ok(find(dbFreeContext()), '证据工具集含 preview_case_bars')
  assert.match(
    String(await find(dbFreeContext())!.invoke({ code: '60051' })),
    /^REJECTED: 参数格式错误：code：股票代码应为 6 位数字/,
  )
  assert.match(String(await find(dbFreeContext())!.invoke({ code: '600519', period: '1m' })), /^REJECTED: /)
  assert.match(
    String(await find(dbFreeContext())!.invoke({ code: '600519', from: '2023/01/01' })),
    /^REJECTED: 参数格式错误：from：日期格式应为 YYYY-MM-DD/,
  )
})

test('ma60Series：不足 60 根为 null，第 60 根起为最近 60 根收盘均值（周线即 60 周均线）', () => {
  const ma = ma60Series(Array.from({ length: 61 }, (_, i) => i + 1))
  assert.equal(ma.length, 61)
  assert.equal(ma[58], null)
  assert.equal(ma[59], 30.5)
  assert.equal(ma[60], 31.5)
  assert.equal(ma60Series(Array.from({ length: 70 }, () => 10))[69], 10)
  assert.deepEqual(ma60Series([1, 2, 3]), [null, null, null])
})

test('证据工具走同一套守卫：形状不过同样是 REJECTED 并计数', async () => {
  const ctx = dbFreeContext()
  const tool = evidenceTools('c1', 'n1', ctx).find((item) => item.name === 'list_trading_days')
  assert.ok(tool)
  const result = String(await tool.invoke({ code: '00001', from: '2024-01-01', to: '2024-02-01' }))
  assert.match(result, /^REJECTED: 参数格式错误：code：股票代码应为 6 位数字，实际收到 "00001"/)
})

test('取消检查先于形状校验：收到停止请求直接返回未执行，不计拒绝', async () => {
  const ctx = dbFreeContext()
  ctx.cancelled = async () => true
  const result = String(await toolOf(ctx, 'write_widgets').invoke({ product: { widgets: 'bad' } }))
  assert.match(result, /^CANCELED: /)
  assert.equal(ctx.fatalReason, null)
})

test('formatSchemaError 对纯 zod 错误也能用：多条去重、上限 6 条、带总数', () => {
  const schema = z.object({
    items: z.array(
      z.object({ ok: z.boolean() }),
    ),
  })
  const input = { items: Array.from({ length: 8 }, (_, i) => ({ ok: `yes${i}` })) }
  const parsed = schema.safeParse(input)
  assert.ok(!parsed.success)
  const text = formatSchemaError(parsed.error, input)
  assert.match(text, /^参数格式错误：items\[0\]\.ok：应为 JSON 布尔值 true\/false，收到字符串 "yes0"——请去掉引号/)
  assert.match(text, /（共 8 处格式错误）$/)
  assert.equal(text.split('；').length, 6)
})

test('coerceToSchema：还原上游 XML 网关把 <svg ...> 拆成键名的畸形 svg 图示项', () => {
  const figureSchema = toolOf(dbFreeContext(), 'write_figure_spec').schema as z.ZodType
  const raw = {
    product: {
      figures: [
        {
          kind: 'svg',
          caption: '盈亏归因三问',
          'svg viewBox="0 0 760 380" xmlns="http://www.w3.org/2000/svg"':
            '<rect x="20" y="24" width="720" height="60" fill="none" stroke="var(--p-line)"/></svg>',
        },
      ],
    },
  }
  const coerced = coerceToSchema(raw, figureSchema)
  assert.equal(coerced.coerced, true)
  const parsed = figureSchema.safeParse(coerced.value)
  assert.equal(parsed.success, true, JSON.stringify(parsed.success ? null : parsed.error.issues))
  const svg = (coerced.value as { product: { figures: { svg?: string }[] } }).product.figures[0]?.svg
  assert.equal(
    svg,
    '<svg viewBox="0 0 760 380" xmlns="http://www.w3.org/2000/svg"><rect x="20" y="24" width="720" height="60" fill="none" stroke="var(--p-line)"/></svg>',
  )
})

test('必填且可为 null 的字段缺键时补 null（生产实案：branching-scenario 终点选项的 next 被模型重写时删掉 → 三连拒挂节）', () => {
  const widgetSchema = toolOf(dbFreeContext(), 'write_widgets').schema as z.ZodType
  const raw = {
    product: {
      widgets: [
        {
          type: 'branching-scenario',
          citations: ['su_0123456789abcdef'],
          scenario: '破位处置',
          entryId: 'n1',
          optimalPath: ['n1', 'n2'],
          nodes: [
            { id: 'n1', prompt: '跌破 M60 怎么办？', options: [{ label: '减仓观察', next: 'n2', feedback: '正确' }] },
            { id: 'n2', prompt: '减完之后？', options: [{ label: '等回踩确认', feedback: '对' }] },
          ],
        },
      ],
    },
  }
  const coerced = coerceToSchema(raw, widgetSchema)
  assert.equal(coerced.coerced, true)
  const parsed = widgetSchema.safeParse(coerced.value)
  assert.equal(parsed.success, true, JSON.stringify(parsed.success ? null : parsed.error.issues))
  const terminal = (
    coerced.value as { product: { widgets: { nodes: { options: { next?: unknown }[] }[] }[] } }
  ).product.widgets[0]!.nodes[1]!.options[0]!
  assert.equal(terminal.next, null, '缺键的必填 nullable 字段应补 null')
  assert.equal('next' in terminal, true)
})

test('嵌套判别联合按判别值下钻：calc-trainer（type → formula）里的数字串照常归一化（生产实案：两节挂起）', () => {
  const widgetSchema = toolOf(dbFreeContext(), 'write_widgets').schema as z.ZodType
  const raw = {
    product: {
      widgets: [
        {
          type: 'calc-trainer',
          citations: ['su_0123456789abcdef'],
          formula: 'drawdown-recovery',
          inputs: { drawdownPct: '50' },
          examples: [
            { inputs: { drawdownPct: '50' }, answer: '100' },
            { inputs: { drawdownPct: '30' }, answer: '42.857142857142854' },
          ],
        },
      ],
    },
  }
  const coerced = coerceToSchema(raw, widgetSchema)
  assert.equal(coerced.coerced, true)
  const parsed = widgetSchema.safeParse(coerced.value)
  assert.equal(parsed.success, true, JSON.stringify(parsed.success ? null : parsed.error.issues))
  const widget = (
    coerced.value as {
      product: { widgets: { inputs: Record<string, unknown>; examples: { inputs: Record<string, unknown>; answer: unknown }[] }[] }
    }
  ).product.widgets[0]!
  assert.equal(widget.inputs.drawdownPct, 50)
  assert.equal(widget.examples[0]!.inputs.drawdownPct, 50)
  assert.equal(widget.examples[1]!.answer, 42.857142857142854)
})

test('collectSchemaIssues：结构化诊断带 code / path / allowed / hint，模板写成 DSL 块名直接点破', () => {
  const figureSchema = toolOf(dbFreeContext(), 'write_figure_spec').schema as z.ZodType
  const figureInput = {
    product: { figures: [{ kind: 'diagram', template: 'cmp', caption: 'x', params: {} }] },
  }
  const figureParsed = figureSchema.safeParse(figureInput)
  assert.ok(!figureParsed.success)
  const figureIssues = collectSchemaIssues(figureParsed.error, figureInput, figureSchema)
  const templateIssue = figureIssues.find((item) => item.path === 'figures[0].template')
  assert.ok(templateIssue, JSON.stringify(figureIssues))
  assert.equal(templateIssue.code, 'invalid_enum')
  assert.deepEqual(templateIssue.allowed, ['chip-contrast', 'chip-horizontal', 'timeline', 'stat-inline'])
  assert.match(templateIssue.hint ?? '', /template 只能取这组值之一/)
  assert.match(templateIssue.message, /"cmp" 是正文 DSL 容器块名，不是图示 template/)
  assert.match(formatSchemaIssues(figureIssues), /^参数格式错误：figures\[0\]\.template：/)

  const widgetSchema = toolOf(dbFreeContext(), 'write_widgets').schema as z.ZodType
  const widgetInput = {
    product: {
      widgets: [
        {
          type: 'mcq-quiz',
          citations: ['su_0123456789abcdef'],
          assertions: { answerUnique: 'yes' },
          question: 'q',
          conceptRefs: ['趋势'],
          options: [
            { id: 'a', label: 'x', explain: '依据甲' },
            { id: 'b', label: 'y', explain: '依据乙' },
          ],
          answerId: 'a',
          extra: 1,
        },
      ],
    },
  }
  const widgetParsed = widgetSchema.safeParse(widgetInput)
  assert.ok(!widgetParsed.success)
  const widgetIssues = collectSchemaIssues(widgetParsed.error, widgetInput, widgetSchema)
  const scalarIssue = widgetIssues.find((item) => item.path === 'widgets[0].assertions.answerUnique')
  assert.ok(scalarIssue, JSON.stringify(widgetIssues))
  assert.equal(scalarIssue.code, 'stringified_scalar')
  assert.equal(scalarIssue.actual, 'yes')
  assert.match(scalarIssue.hint ?? '', /布尔值直接写 true\/false/)
  const extraIssue = widgetIssues.find((item) => item.code === 'unrecognized_keys')
  assert.ok(extraIssue, JSON.stringify(widgetIssues))
  assert.equal(extraIssue.path, 'widgets[0]')
  assert.match(extraIssue.hint ?? '', /删去未定义字段/)
})

test('nearestId：id 写错一位给最近似候选，差太远或无候选返回 null', () => {
  const candidates = ['su_095c80985b6b464a', 'su_11aa22bb33cc44dd']
  assert.equal(nearestId(candidates, 'su_095c80985b6b464a0'), 'su_095c80985b6b464a')
  assert.equal(nearestId(candidates, 'SU_095C80985B6B464A'), 'su_095c80985b6b464a', '已有 id 原样返回（大小写不敏感匹配）')
  assert.equal(nearestId(candidates, 'su_zzzzzzzzzzzzzzzz'), null)
  assert.equal(nearestId([], 'su_095c80985b6b464a'), null)
})

test('素材单元 id 写错（生产实案多打一位 0）：诊断点明格式并给最近似真实 id', async () => {
  const ctx = dbFreeContext()
  ctx.unitIdCandidates = async () => ['su_095c80985b6b464a', 'su_11aa22bb33cc44dd']
  const result = String(
    await toolOf(ctx, 'write_figure_spec').invoke({
      product: { figures: [{ kind: 'keyframe', unitId: 'su_095c80985b6b464a0', caption: 'x' }] },
    }),
  )
  assert.match(result, /^REJECTED: /)
  assert.match(
    result,
    /figures\[0\]\.unitId：应为真实素材单元 id（格式 su_ 加 16 位十六进制，原样复制 search_source_units 返回的 id，不要增删字符），实际收到 "su_095c80985b6b464a0"——是否想写 su_095c80985b6b464a？/,
  )
})

test('su_ id 写错但无近似候选时不硬猜：只留格式修法', async () => {
  const ctx = dbFreeContext()
  ctx.unitIdCandidates = async () => ['su_11aa22bb33cc44dd']
  const result = String(
    await toolOf(ctx, 'write_figure_spec').invoke({
      product: { figures: [{ kind: 'keyframe', unitId: 'su_095c80985b6b464', caption: 'x' }] },
    }),
  )
  assert.match(result, /实际收到 "su_095c80985b6b464"/)
  assert.doesNotMatch(result, /是否想写/)
})
