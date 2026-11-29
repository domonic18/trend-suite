import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resyncQuotesMessage, retrySectionMessage } from './productionActions'

/**
 * 右栏按钮 = 对话消息（arch/08 §4.1）：生产动作只有一个入口——对话流。
 * 消息必须带节 id：Agent 靠它选节，节 id 来自看板的真实 id。
 */

test('重试该节：消息带节名与 sectionId', () => {
  const text = retrySectionMessage({ title: '趋势的定义', sectionId: 'sec_1' })
  assert.ok(text.includes('趋势的定义'))
  assert.ok(text.includes('sec_1'))
  assert.ok(text.startsWith('重试'))
})

test('同步行情：消息带节名与 sectionId，并说明等行情到齐', () => {
  const text = resyncQuotesMessage({ title: '级别的概念', sectionId: 'sec_2' })
  assert.ok(text.includes('级别的概念'))
  assert.ok(text.includes('sec_2'))
  assert.ok(text.includes('行情'))
})
