import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DynamicStructuredTool } from '@langchain/core/tools'
import { z } from 'zod/v4'
import { toOpenAiTool } from './openai-tool'

/**
 * 工具字段级指引（.describe）必须活着到达模型：langchain 的 convertToOpenAITool
 * 走的是 @langchain/core 自带的另一份 zod 实例，读不到本仓 zod/v4 注册表里的
 * 描述——全被丢空（生产实案：契约即文档的规则文案永远到不了模型眼前）。
 */

test('zod 工具的字段 .describe() 原样进 wire parameters', () => {
  const tool = new DynamicStructuredTool({
    name: 'write_demo',
    description: '演示工具',
    schema: z.object({
      answer: z.number().describe('复算得到的数值，必须与公式一致'),
      options: z
        .array(z.object({ label: z.string().describe('选项文案') }))
        .describe('可选答案列表'),
    }),
    func: async () => 'ok',
  })

  const wire = toOpenAiTool(tool)
  assert.equal(wire.function.name, 'write_demo')
  assert.equal(wire.function.description, '演示工具')
  const text = JSON.stringify(wire.function.parameters)
  assert.ok(text.includes('复算得到的数值，必须与公式一致'), '字段描述到达模型')
  assert.ok(text.includes('选项文案'), '嵌套字段描述到达模型')
  assert.ok(text.includes('可选答案列表'), '数组字段描述到达模型')
})

test('已是 wire 形态的工具原样透传', () => {
  const wire = toOpenAiTool({
    type: 'function',
    function: { name: 'raw_tool', description: '原始', parameters: { type: 'object' } },
  })
  assert.deepEqual(wire, {
    type: 'function',
    function: { name: 'raw_tool', description: '原始', parameters: { type: 'object' } },
  })
})
