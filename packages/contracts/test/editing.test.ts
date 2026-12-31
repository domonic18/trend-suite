import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  figureBlockPatchRequest,
  klineEditRequest,
  sectionBodyEditRequest,
  sectionContentView,
} from '../src/index'

/**
 * 轻量编辑入参契约（T17）：乐观锁 baseHash 必带；图块专用操作与 K 线编辑的边界。
 */

const HASH = 'a'.repeat(64)

test('sectionBodyEditRequest：body 非空且 ≤30000、baseHash 为 sha256、note 可空', () => {
  assert.equal(sectionBodyEditRequest.safeParse({ body: 'x', baseHash: HASH }).success, true)
  assert.equal(sectionBodyEditRequest.safeParse({ body: '', baseHash: HASH }).success, false)
  assert.equal(sectionBodyEditRequest.safeParse({ body: 'x', baseHash: 'abc' }).success, false)
  assert.equal(sectionBodyEditRequest.safeParse({ body: 'x', baseHash: HASH, note: 'n'.repeat(201) }).success, false)
})

test('figureBlockPatchRequest：replace 必带合法 figureId，remove 不带；line 从 1 起', () => {
  const replace = figureBlockPatchRequest.safeParse({
    line: 5,
    baseHash: HASH,
    action: { type: 'replace', figureId: 'fig_0123456789abcdef' },
  })
  assert.equal(replace.success, true)
  assert.equal(
    figureBlockPatchRequest.safeParse({ line: 1, baseHash: HASH, action: { type: 'remove' } }).success,
    true,
  )
  assert.equal(
    figureBlockPatchRequest.safeParse({ line: 0, baseHash: HASH, action: { type: 'remove' } }).success,
    false,
  )
  assert.equal(
    figureBlockPatchRequest.safeParse({ line: 1, baseHash: HASH, action: { type: 'replace', figureId: 'x' } })
      .success,
    false,
  )
})

test('klineEditRequest：patch 至少一项，code 六位数字，windowStart 为 ISO 日期，fetch 默认 true', () => {
  const ok = klineEditRequest.parse({
    baseHash: HASH,
    stockId: 'cst_0123456789abcdef',
    patch: { period: '1w' },
  })
  assert.equal(ok.fetch, true)
  assert.equal(
    klineEditRequest.safeParse({ baseHash: HASH, stockId: 'cst_0123456789abcdef', patch: {} }).success,
    false,
  )
  assert.equal(
    klineEditRequest.safeParse({ baseHash: HASH, stockId: 'cst_0123456789abcdef', patch: { code: '60051' } })
      .success,
    false,
  )
  assert.equal(
    klineEditRequest.safeParse({
      baseHash: HASH,
      stockId: 'cst_0123456789abcdef',
      patch: { windowStart: '2024/03/01' },
    }).success,
    false,
  )
})

test('sectionContentView.bodyHash：无正文为 null，有正文为 64 位十六进制', () => {
  const base = {
    courseId: 'crs_0123456789abcdef',
    sectionId: '1-1',
    title: '趋势的定义',
    theme: 'classic',
    dslVersion: 2,
    bodyStatus: 'draft',
    format: 'dsl',
    deck: null,
    figures: [],
    units: [],
    caseStocks: [],
    widgets: [],
  }
  assert.equal(sectionContentView.safeParse({ ...base, body: null, bodyHash: null }).success, true)
  assert.equal(sectionContentView.safeParse({ ...base, body: '# x', bodyHash: 'zz' }).success, false)
})
