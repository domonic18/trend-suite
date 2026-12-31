import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { CaseStockRow, QuoteBarRow } from '@/server/content/quotes/repo'
import { barsReportOf } from './bars'

/** 行情报告：作者据此挑案例、定标注与判断点；区间与错误口径都要说人话。 */

function stockOf(overrides: Partial<CaseStockRow> = {}): CaseStockRow {
  return {
    id: 'cst_1',
    course_id: 'crs_1',
    section_id: '1-1',
    code: '600900',
    name: '长江电力',
    exchange: 'SH',
    period: '1d',
    window_start: '2024-05-21',
    window_end: '2024-08-30',
    events: [{ date: '2024-06-14', label: '分红实施' }],
    notes: [],
    updated_at: new Date(0),
    ...overrides,
  }
}

function barsOf(count: number): QuoteBarRow[] {
  return Array.from({ length: count }, (_, index) => {
    const day = String((index % 28) + 1).padStart(2, '0')
    const month = String(5 + Math.floor(index / 28)).padStart(2, '0')
    const close = 10 + index * 0.1
    return {
      d: `2024-${month}-${day}`,
      o: close - 0.05,
      h: close + 0.2,
      l: close - 0.3,
      c: close,
      v: 1000 + (index % 7 === 0 ? 4000 : 0),
      synced_at: new Date(0),
    }
  })
}

test('概况：区间、最高最低、大波动与均线口径都写出来', () => {
  const report = barsReportOf(stockOf(), barsOf(70))
  assert.equal(report.ok, true)
  assert.match(report.text, /长江电力 600900 · 日线（前复权）/)
  assert.match(report.text, /区间最高价/)
  assert.match(report.text, /最低价/)
  assert.match(report.text, /放量日/)
  assert.match(report.text, /已知事件：2024-06-14 分红实施/)
  assert.equal(report.from, '2024-05-01')
  assert.equal(report.to, '2024-07-14')
})

test('from/to 收窄与越界：裁到行情覆盖范围，不足 5 根与完全越界都说清楚', () => {
  const bars = barsOf(70)
  const narrowed = barsReportOf(stockOf(), bars, { from: '2024-05-10', to: '2024-05-20' })
  assert.equal(narrowed.ok, true)
  assert.equal(narrowed.from, '2024-05-10')
  assert.equal(narrowed.to, '2024-05-20')

  const tooShort = barsReportOf(stockOf(), bars, { from: '2024-05-01', to: '2024-05-03' })
  assert.equal(tooShort.ok, false)
  assert.match(tooShort.text, /不足 5 根/)

  const beyond = barsReportOf(stockOf(), bars, { from: '2030-01-01' })
  assert.equal(beyond.ok, false)
  assert.match(beyond.text, /之后没有行情/)

  const empty = barsReportOf(stockOf(), [])
  assert.equal(empty.ok, false)
  assert.match(empty.text, /没有行情数据/)
})

test('逐日数据表：最多 90 行，列头与量比 / 均线缺失占位齐全', () => {
  const report = barsReportOf(stockOf(), barsOf(70), { rows: true })
  assert.match(report.text, /日期 开 高 低 收 涨跌 量\(万手\) 量比 M20 M60/)
  assert.match(report.text, /—/)
  const lines = report.text.split('\n').filter((line) => /^2024-/.test(line))
  assert.ok(lines.length <= 90)
})
