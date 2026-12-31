import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatDateTime, formatTime } from './format'

/**
 * 时刻展示一律 Asia/Shanghai（此前 formatDateTime 直接截 ISO 字符串 = UTC，
 * 列表里的「创建于」比账本实际时刻早 8 小时）。
 */

test('formatDateTime：UTC 时刻换算到 Asia/Shanghai 再展示', () => {
  assert.equal(formatDateTime('2026-11-08T01:30:00.000Z'), '2026-11-08 09:30')
  assert.equal(formatDateTime('2026-11-08T16:00:00.000Z'), '2026-11-09 00:00')
  assert.equal(formatDateTime('2026-12-31T23:59:59.999Z'), '2027-01-01 07:59')
})

test('formatTime：MM-DD HH:mm:ss（Asia/Shanghai）', () => {
  assert.equal(formatTime('2026-11-08T01:30:05.000Z'), '11-08 09:30:05')
  assert.equal(formatTime('2026-01-01T16:00:00.000Z'), '01-02 00:00:00')
})

test('非法时刻原样返回，不抛错', () => {
  assert.equal(formatDateTime('not-a-date'), 'not-a-date')
  assert.equal(formatTime('not-a-date'), 'not-a-date')
})
