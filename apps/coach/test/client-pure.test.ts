import assert from 'node:assert/strict'
import test from 'node:test'
import { formatClock, formatLocalTime } from '../src/client/format.js'

test('学习时间：毫秒转 mm:ss / h:mm:ss，负数与非法值显示为 00:00', () => {
  assert.equal(formatClock(0), '00:00')
  assert.equal(formatClock(42_000), '00:42')
  assert.equal(formatClock(62_500), '01:02')
  assert.equal(formatClock(3_723_000), '1:02:03')
  assert.equal(formatClock(-1), '00:00')
  assert.equal(formatClock(Number.NaN), '00:00')
})

test('额度流水时间显示稳定', () => {
  assert.match(formatLocalTime('2026-12-22T10:00:00.000+08:00'), /^2026-12-22 \d\d:\d\d$/)
  assert.equal(formatLocalTime('not-a-date'), 'not-a-date')
})
