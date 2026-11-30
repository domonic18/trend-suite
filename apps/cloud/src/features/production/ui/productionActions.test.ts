import { test } from 'node:test'
import assert from 'node:assert/strict'
import { retrySectionMessage } from './productionActions'

/**
 * 右栏按钮 = 对话消息（arch/08 §4.1）：生产动作的入口是对话流。
 * 消息必须带节 id：Agent 靠它选节，节 id 来自看板的真实 id。
 */

test('重试该节：消息带节名与 sectionId', () => {
  const text = retrySectionMessage({ title: '趋势的定义', sectionId: 'sec_1' })
  assert.ok(text.includes('趋势的定义'))
  assert.ok(text.includes('sec_1'))
  assert.ok(text.startsWith('重试'))
})
