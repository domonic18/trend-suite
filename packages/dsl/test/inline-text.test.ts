import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ANCHOR_SPLIT, stripAnchors, stripInline } from '../src/inline-text'

/**
 * 可见面零内部码（arch/06 §10）：生产实案（2026-12）容器块正文裸渲染，
 * 教师看到 [[unit:su_…|…]] 原文——锚必须折叠/渲染成标签，id 不露。
 */

test('stripInline：数据字段里锚与样式标记都折叠成纯文本，白名单外原样', () => {
  assert.equal(stripInline('[重点]{c=blue} 见 [[unit:su_x|证据]]'), '重点 见 证据')
  assert.equal(stripInline('[a]{c=pink} **粗**'), '[a]{c=pink} **粗**')
})

test('stripAnchors：unit/stock 锚折叠为标签，普通文本（含加粗）原样', () => {
  assert.equal(stripAnchors('见 [[unit:su_95c80985b6b464a0|万宗归于趋势]] 一节'), '见 万宗归于趋势 一节')
  assert.equal(stripAnchors('对比 [[stock:600519|贵州茅台]] 的走法'), '对比 贵州茅台 的走法')
  assert.equal(stripAnchors('[[unit:su_x|  标签  ]]'), '标签')
  assert.equal(stripAnchors('无锚文本 **加粗**'), '无锚文本 **加粗**')
  assert.equal(stripAnchors('连续 [[unit:a|甲]][[stock:b|乙]] 两枚'), '连续 甲乙 两枚')
})

test('ANCHOR_SPLIT：共享 g 正则重复 matchAll/replace 不串 lastIndex', () => {
  assert.equal([...'a [[unit:x|甲]]'.matchAll(ANCHOR_SPLIT)].length, 1)
  assert.equal([...'b [[unit:y|乙]] c [[stock:z|丙]]'.matchAll(ANCHOR_SPLIT)].length, 2)
  assert.equal(stripAnchors('[[unit:x|甲]]'), '甲')
  assert.equal([...'d [[unit:x|甲]]'.matchAll(ANCHOR_SPLIT)].length, 1)
})
