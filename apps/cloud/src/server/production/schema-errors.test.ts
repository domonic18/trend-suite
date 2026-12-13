import { test } from 'node:test'
import assert from 'node:assert/strict'
import { convertToOpenAITool } from '@langchain/core/utils/function_calling'
import { z } from 'zod/v4'
import { evidenceTools } from './evidence'
import { MAX_TOOL_REJECTS } from './limits'
import { formatSchemaError } from './schema-errors'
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
    { product: { figures: { item: [{ kind: 'generated', caption: 'x', prompt: 'p' }] } } },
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
  assert.match(
    String(result),
    /^REJECTED: 参数格式错误：figures：应为 JSON 数组 \[\.\.\.\]，收到 \{"item":\[\.\.\.\]\}——请直接写数组 \[\.\.\.\]，不要包一层 \{"item":\.\.\.\}/,
  )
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

test('常见格式病的诊断直接给修法：布尔去引号 / 未知判别值 / 秒数单位 / 日期与代码位数', async () => {
  const widgets = toolOf(dbFreeContext(), 'write_widgets')
  const booleanAsString = String(
    await widgets.invoke({
      product: {
        widgets: [
          {
            type: 'mcq-quiz',
            citations: ['su_0123456789abcdef'],
            assertions: { answerUnique: 'true' },
            question: 'q',
            conceptRefs: ['趋势'],
            options: [
              { id: 'a', label: 'x' },
              { id: 'b', label: 'y' },
            ],
            answerId: 'a',
          },
        ],
      },
    }),
  )
  assert.match(booleanAsString, /widgets\[0\]\.assertions\.answerUnique：应为 JSON 布尔值 true，收到字符串 "true"——请去掉引号/)

  const unknownType = String(
    await toolOf(dbFreeContext(), 'write_widgets').invoke({
      product: { widgets: [{ type: 'pie-chart', citations: ['su_0123456789abcdef'] }] },
    }),
  )
  assert.match(unknownType, /widgets\[0\]\.type：取值不合法（type 只能是工具 schema 里列出的值之一），实际收到 "pie-chart"/)

  const secHint = String(
    await toolOf(dbFreeContext(), 'write_figure_spec').invoke({
      product: { figures: [{ kind: 'keyframe', unitId: 'su_0123456789abcdef', caption: 'x', secHint: '12000' }] },
    }),
  )
  assert.match(secHint, /secHint：应为数字，收到字符串 "12000"——请去掉引号（secHint 单位为秒，非毫秒，且须为非负整数）/)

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

test('图示判别联合按模型实际填的分支定位：template 错就列举合法 template', async () => {
  const result = String(
    await toolOf(dbFreeContext(), 'write_figure_spec').invoke({
      product: { figures: [{ kind: 'diagram', template: 'pie', caption: 'x', params: {} }] },
    }),
  )
  assert.match(result, /figures\[0\]\.template：取值只能是 "chip-contrast" \/ "chip-horizontal" \/ "timeline" \/ "stat-inline"，实际收到 "pie"/)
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
