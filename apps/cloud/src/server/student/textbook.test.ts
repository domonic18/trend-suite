import assert from 'node:assert/strict'
import { test } from 'node:test'
import { plainTextOfBody } from './textbook'

test('教材正文 DSL 转纯文本：去围栏/组件 JSON/记法，引用保留标签文本', () => {
  const body = [
    '# 有效跌破M60的三个条件',
    '',
    '见 [[unit:su_1|原片 00:55]] 与 [[stock:600519|贵州茅台]]。',
    ':::sidenote',
    '放量、缩量都算破位。',
    ':::',
    '{"type":"cmp","rows":[]}',
    '**量能配合** `M60` 是权威口径',
    '> 原话摘录 [[unit:su_2|原片 01:49]]',
  ].join('\n')
  assert.equal(
    plainTextOfBody(body),
    `有效跌破M60的三个条件
见 原片 00:55 与 贵州茅台。
放量、缩量都算破位。
量能配合 M60 是权威口径
原话摘录 原片 01:49`,
  )
})

test('教材正文转纯文本：非 JSON 的普通花括号行保留，空正文返回空串', () => {
  assert.equal(plainTextOfBody('{不是 JSON}\n正文'), '{不是 JSON}\n正文')
  assert.equal(plainTextOfBody(''), '')
  assert.equal(plainTextOfBody(':::\n{"a":1}\n:::'), '')
})
