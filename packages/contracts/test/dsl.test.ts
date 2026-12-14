import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dslErrorCode, figureQuotas, parseJsonLenient } from '../src/index'

/**
 * JSON 容器块的宽松解析（arch/06 §2.1）：校验器与渲染器共用同一函数——
 * 「服务端判过、客户端渲不出」的漂移只能靠单一真相源挡住。
 */

test('标准 JSON 原样解析（多行也算合法）', () => {
  assert.deepEqual(parseJsonLenient('{"items":[{"title":"甲"}]}'), { items: [{ title: '甲' }] })
  assert.deepEqual(
    parseJsonLenient('{\n  "items": [\n    { "title": "甲" }\n  ]\n}'),
    { items: [{ title: '甲' }] },
  )
})

test('尾逗号被剔除：对象与数组的尾逗号都放行', () => {
  assert.deepEqual(parseJsonLenient('{"items":[{"title":"甲","desc":"乙"},]}'), {
    items: [{ title: '甲', desc: '乙' }],
  })
  assert.deepEqual(parseJsonLenient('{"left":{"head":"甲","items":["一","二",],},}'), {
    left: { head: '甲', items: ['一', '二'] },
  })
  assert.deepEqual(parseJsonLenient('{"items": [ { "title": "甲" } , ] }'), {
    items: [{ title: '甲' }],
  })
})

test('字符串里的逗号与花括号不被误伤', () => {
  assert.deepEqual(parseJsonLenient('{"title":"收盘，,} 不是尾逗号","desc":"a, b"}'), {
    title: '收盘，,} 不是尾逗号',
    desc: 'a, b',
  })
  // 走剔除分支：尾逗号在字符串外，字符串内的 ",}" 必须原样保留。
  assert.deepEqual(parseJsonLenient('{"title":"收盘，,} 不是尾逗号",}'), {
    title: '收盘，,} 不是尾逗号',
  })
  assert.deepEqual(parseJsonLenient('{"title":"引号 \\" 后的 ,}","desc":"x"}'), {
    title: '引号 " 后的 ,}',
    desc: 'x',
  })
})

test('真语法错照旧抛错（不把坏 JSON 猜成对的）', () => {
  assert.throws(() => parseJsonLenient('{"items":[{"title":"甲"}'))
  assert.throws(() => parseJsonLenient("{'title':'单引号'}"))
  assert.throws(() => parseJsonLenient('{"items": }'))
})

test('图示配额含 svg 通道，错误码表含 svg 两码', () => {
  assert.equal(figureQuotas.svg, 4)
  const codes = dslErrorCode.options as readonly string[]
  assert.ok(codes.includes('svg_not_safe'))
  assert.ok(codes.includes('svg_quota_exceeded'))
})
