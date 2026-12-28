import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DSL_VERSION,
  DIRECTIVE_MIN_VERSION,
  V3_DIRECTIVES,
  directiveAllowedInVersion,
  dslErrorCode,
  dslLabAttrs,
  dslQuotas,
  figureQuotas,
  parseJsonLenient,
} from '../src/index'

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

test('DSL v3：:::lab 只在 dslVersion ≥ 3 可用，配额与错误码齐备', () => {
  assert.equal(DSL_VERSION, 3)
  assert.deepEqual([...V3_DIRECTIVES], ['lab'])
  assert.equal(DIRECTIVE_MIN_VERSION.lab, 3)
  assert.equal(directiveAllowedInVersion('lab', 2), false)
  assert.equal(directiveAllowedInVersion('lab', 3), true)
  assert.equal(dslQuotas.lab, 4)
  const codes = dslErrorCode.options as readonly string[]
  for (const code of ['lab_widget_unknown', 'lab_widget_ambiguous', 'lab_quota_exceeded']) {
    assert.ok(codes.includes(code), code)
  }
})

test(':::lab 属性：key 必填 1–40、caption 可选 1–200', () => {
  assert.equal(dslLabAttrs.safeParse({ key: 'damping-lab' }).success, true)
  assert.equal(dslLabAttrs.safeParse({ key: 'damping-lab', caption: '阻尼衰减实验室' }).success, true)
  assert.equal(dslLabAttrs.safeParse({}).success, false)
  assert.equal(dslLabAttrs.safeParse({ key: '' }).success, false)
  assert.equal(dslLabAttrs.safeParse({ key: 'x'.repeat(41) }).success, false)
  assert.equal(dslLabAttrs.safeParse({ key: 'a', caption: '' }).success, false)
  assert.equal(dslLabAttrs.safeParse({ key: 'a', caption: 'x'.repeat(201) }).success, false)
})
