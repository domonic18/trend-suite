import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod/v4'
import { DIAGRAM_TEMPLATE_GUIDE, DIAGRAM_TEMPLATE_NAMES } from '@trend-suite/contracts'
import { buildSectionTools, SectionRunContext } from './tools'
import type { SectionRow } from './repo'

/**
 * 图示工具的产物形状（arch/05 §6 节级 Agent，原第 4 步验收）：
 * 端到端实测暴露——草稿 schema 原本是 `params: record<string, unknown>`，
 * 形状只写在提示词散文里，模型看不见就乱填（items 写成对象、leftCount 写成字符串），
 * 服务端复检必然拒绝。
 *
 * 修法：diagram 的 params 就是模板参数形状本身（契约包单一真相源），于是
 * **模型看得见**——这里断言的是「模型收到的那份 JSON schema」。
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

/** 只建工具不调用：schema 检查不触库（ctx.cancelled 只在 func 里走）。 */
function figureTool() {
  const ctx = new SectionRunContext({ section: SECTION, jobId: 'job_test' })
  const tool = buildSectionTools(ctx).find((item) => item.name === 'write_figure_spec')
  assert.ok(tool, 'write_figure_spec 在节工具集里')
  return tool!
}

/** 模型收到的 parameters 就是通道 put 上 wire 的那份：本仓 zod 直转（保住 describe）。 */
function toolJsonSchema(): Record<string, unknown> {
  return JSON.parse(
    JSON.stringify(z.toJSONSchema(figureTool().schema as z.ZodType, { unrepresentable: 'any' })),
  ) as Record<string, unknown>
}

test('模型看到的工具 schema 里含模板参数的字段与取值域', () => {
  const schema = JSON.stringify(toolJsonSchema())
  assert.ok(schema.includes('chip-contrast'), '模板白名单在 schema 里')
  assert.ok(schema.includes('leftCount'), 'chip-contrast 的 leftCount 在 schema 里')
  assert.ok(schema.includes('rightLabel'), 'chip-contrast 的 rightLabel 在 schema 里')
  assert.ok(schema.includes('stat-inline'), 'stat-inline 在 schema 里')
  // params 不再是自由键值对：形状必须展开成具体字段。
  assert.ok(!schema.includes('"additionalProperties":true'), 'params 不该退化成自由键值对')
})

test('第一步层就拒掉形状错的图示产物（数组写成对象、数字写成字符串）', () => {
  const schema = figureTool().schema as { safeParse: (v: unknown) => { success: boolean } }
  const itemsAsObject = schema.safeParse({
    product: {
      figures: [
        {
          kind: 'diagram',
          caption: '三种趋势下的操作力度',
          template: 'stat-inline',
          params: { items: { label: '最大回撤', value: '12%' } },
        },
      ],
    },
  })
  assert.equal(itemsAsObject.success, false, 'items 是对象不是数组 → 第一层就拒')

  const countAsString = schema.safeParse({
    product: {
      figures: [
        {
          kind: 'diagram',
          caption: '顺势与逆势对照',
          template: 'chip-contrast',
          params: {
            title: '顺势 vs 逆势',
            leftLabel: '顺势',
            rightLabel: '逆势',
            leftCount: '12',
            rightCount: 8,
          },
        },
      ],
    },
  })
  assert.equal(countAsString.success, false, 'leftCount 是字符串不是数字 → 第一层就拒')

  const ok = schema.safeParse({
    product: {
      figures: [
        {
          kind: 'diagram',
          caption: '顺势与逆势对照',
          template: 'chip-contrast',
          params: {
            title: '顺势 vs 逆势',
            leftLabel: '顺势',
            rightLabel: '逆势',
            leftCount: 12,
            rightCount: 8,
          },
        },
      ],
    },
  })
  assert.equal(ok.success, true, '形状对就过')
})

test('模型 schema 里看得见四个模板的用法指引，描述里有模板反例与 unitId 原样复制提醒', () => {
  const schema = JSON.stringify(toolJsonSchema())
  for (const name of DIAGRAM_TEMPLATE_NAMES) {
    assert.ok(schema.includes(DIAGRAM_TEMPLATE_GUIDE[name]), `schema 里带模板 ${name} 的用法指引`)
  }

  const description = figureTool().description
  for (const name of DIAGRAM_TEMPLATE_NAMES) {
    assert.ok(description.includes(DIAGRAM_TEMPLATE_GUIDE[name]), `描述里带模板 ${name} 的用法指引`)
  }
  // 生产实案：模型把正文 DSL 块名 cmp 当 diagram template 填——描述里明确排除。
  assert.match(description, /别把正文 DSL 块名如 cmp .*当 template/)
  assert.match(description, /原样复制.*不增删字符/)
})
