import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod/v4'
import {
  contentText,
  estimate,
  estimateMessage,
  estimateMessages,
  estimateSystem,
  estimateTools,
} from './tokens'

/**
 * 上下文 token 估算口径（arch/05 §6）：按字符分类（中文 4 / 字母数字 1 / 其余 2，
 * 3 units 记 1 token），消息、工具定义与系统提示词各计一次、无双计。
 */

test('estimate：中文/字母数字/标点分类计 units，向上取整，空串为 0', () => {
  assert.equal(estimate(''), 0)
  assert.equal(estimate('abc'), 1)
  assert.equal(estimate('abcd'), 2)
  assert.equal(estimate('中'), 2)
  assert.equal(estimate('中文'), 3)
  assert.equal(estimate(' '), 1)
  assert.ok(estimate('中'.repeat(300)) > estimate('a'.repeat(300)), '中文按高估口径计')
  assert.equal(estimate('中文abc'), estimate('中文abc'), '同一输入逐字符确定')
})

test('contentText：字符串原样、content blocks 拼接 text，其余为空', () => {
  assert.equal(contentText('正文'), '正文')
  assert.equal(contentText([{ text: '前' }, '后', { type: 'image' }]), '前后')
  assert.equal(contentText(undefined), '')
  assert.equal(contentText(42), '')
})

test('estimateMessage：正文 + tool_calls 序列化 + 结构开销', () => {
  const plain = estimateMessage({ content: 'abc' })
  assert.equal(plain, 1 + 4)
  const withCalls = estimateMessage({
    content: '',
    tool_calls: [{ name: 'write_section_draft', args: { text: 'abc' }, id: 'c1' }],
  })
  assert.ok(withCalls > plain, 'tool_calls 计入')
  assert.equal(estimateMessage(null), 0)
  assert.equal(estimateMessages([{ content: 'a' }, { content: 'b' }]), 5 + 5)
})

test('estimateSystem：字符串与 blocks 同口径', () => {
  assert.equal(estimateSystem('abc'), estimate('abc'))
  assert.equal(estimateSystem([{ text: 'abc' }]), estimate('abc'))
})

test('estimateTools：name/description/schema 各计一次，无可转 schema 时按参数估', () => {
  const schema = z.object({ query: z.string().optional() })
  const withSchema = estimateTools([{ name: 'load_tools', description: '加载写工具', schema }])
  const jsonSchema = JSON.stringify(z.toJSONSchema(schema, { unrepresentable: 'any' }))
  assert.equal(withSchema, estimate(`load_tools\n加载写工具\n${jsonSchema}`))
  const withParameters = estimateTools([{ name: 't', description: 'd', parameters: { type: 'object' } }])
  assert.equal(withParameters, estimate('t\nd\n{"type":"object"}'))
  assert.equal(estimateTools([]), 0)
})
