import 'server-only'
import type { CaseStockRow, QuoteBarRow } from '@/server/content/quotes/repo'

/**
 * 真实行情的「看懂它」报告（arch/05 §6.2）：给作者的不只是逐日数字，还有这段行情
 * 里值得注意的日子（放量、大波动、局部高低点、与 M60 的上下关系变化）——作者据此
 * 挑案例、定标注与判断点，日期一律以这里返回的为准，不凭记忆写行情。
 * 纯函数：行情由调用方取好传入。
 */

export type BarsReportInput = {
  from?: string | undefined
  to?: string | undefined
  /** 附逐日数据表（最多 90 行）。 */
  rows?: boolean | undefined
}

export type BarsReport = {
  ok: boolean
  text: string
  /** 实际生效的区间（裁到行情覆盖范围内）。 */
  from: string
  to: string
}

const PERIOD_LABEL: Record<string, string> = { '1d': '日线（前复权）', '1w': '周线（前复权）' }

export function periodLabelOf(period: string): string {
  return PERIOD_LABEL[period] ?? '日线（前复权）'
}

function sma(values: number[], n: number): (number | null)[] {
  const out: (number | null)[] = new Array<number | null>(values.length).fill(null)
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!
    if (i >= n) sum -= values[i - n]!
    if (i >= n - 1) out[i] = sum / n
  }
  return out
}

const f2 = (value: number): string => value.toFixed(2)
const pctText = (value: number): string => `${value >= 0 ? '+' : '−'}${Math.abs(value * 100).toFixed(1)}%`

export function barsReportOf(stock: CaseStockRow, bars: readonly QuoteBarRow[], input: BarsReportInput = {}): BarsReport {
  if (bars.length === 0) {
    return {
      ok: false,
      text: `${stock.name} ${stock.code} 在 ${stock.window_start} ~ ${stock.window_end} 窗口内没有行情数据——换一只案例股，或先用 preview_case_bars 看覆盖情况`,
      from: stock.window_start,
      to: stock.window_end,
    }
  }
  const first = bars[0]!.d
  const last = bars[bars.length - 1]!.d
  const a = input.from ? bars.findIndex((row) => row.d >= input.from!) : 0
  const b = input.to ? bars.findLastIndex((row) => row.d <= input.to!) : bars.length - 1
  if (input.from && a < 0) {
    return { ok: false, text: `${input.from} 之后没有行情（这段行情到 ${last}）`, from: stock.window_start, to: last }
  }
  if (input.to && b < 0) {
    return { ok: false, text: `${input.to} 之前没有行情（这段行情从 ${first} 开始）`, from: first, to: stock.window_end }
  }
  if (b - a < 4) {
    return {
      ok: false,
      text: `${input.from ?? first} ~ ${input.to ?? last} 这段区间不足 5 根 K 线，把 from / to 放宽一点（这段行情共 ${bars.length} 根：${first} ~ ${last}）`,
      from: bars[a]?.d ?? first,
      to: bars[b]?.d ?? last,
    }
  }
  const closes = bars.map((row) => row.c)
  const ma20 = sma(closes, 20)
  const ma60 = sma(closes, 60)
  const chg = (i: number): number => (i > 0 ? bars[i]!.c / bars[i - 1]!.c - 1 : 0)
  const volx = (i: number): number | null => {
    if (i < 20) return null
    const prev = bars.slice(i - 20, i)
    return bars[i]!.v / (prev.reduce((sum, row) => sum + row.v, 0) / prev.length)
  }
  const lines: string[] = []
  lines.push(`${stock.name} ${stock.code} · ${periodLabelOf(stock.period)} · ${bars[a]!.d} ~ ${bars[b]!.d} · ${b - a + 1} 根`)
  let hi = a
  let lo = a
  for (let i = a; i <= b; i++) {
    if (bars[i]!.h > bars[hi]!.h) hi = i
    if (bars[i]!.l < bars[lo]!.l) lo = i
  }
  lines.push(
    `收盘 ${f2(bars[a]!.c)} → ${f2(bars[b]!.c)}（${pctText(bars[b]!.c / bars[a]!.c - 1)}）；区间最高价 ${f2(bars[hi]!.h)}（${bars[hi]!.d}），最低价 ${f2(bars[lo]!.l)}（${bars[lo]!.d}）`,
  )
  const events = stock.events.filter((event) => event.date >= bars[a]!.d && event.date <= bars[b]!.d)
  const heavy: [number, number][] = []
  const moves: [number, number][] = []
  for (let i = a; i <= b; i++) {
    const x = volx(i)
    if (x !== null && x >= 2) heavy.push([x, i])
    if (Math.abs(chg(i)) >= 0.035) moves.push([Math.abs(chg(i)), i])
  }
  const day = (i: number): string => `${bars[i]!.d} 收 ${f2(bars[i]!.c)}（${pctText(chg(i))}）`
  if (heavy.length > 0) {
    lines.push(
      `放量日（当日量 ≥ 之前 20 日均量 2 倍）：${heavy
        .sort((p, q) => q[0] - p[0])
        .slice(0, 8)
        .map(([, i]) => `${day(i)} 量 ${volx(i)!.toFixed(1)} 倍`)
        .join('；')}`,
    )
  }
  if (moves.length > 0) {
    lines.push(
      `大波动日（单日涨跌 ≥ 3.5%）：${moves
        .sort((p, q) => q[0] - p[0])
        .slice(0, 8)
        .map(([, i]) => day(i))
        .join('；')}`,
    )
  }
  const w = Math.min(10, Math.floor((b - a) / 4))
  const highs: [number, number][] = []
  const lows: [number, number][] = []
  for (let i = a + w; i <= b - w; i++) {
    const win = bars.slice(i - w, i + w + 1)
    if (bars[i]!.h >= Math.max(...win.map((row) => row.h))) {
      highs.push([bars[i]!.h - Math.min(...win.map((row) => row.l)), i])
    }
    if (bars[i]!.l <= Math.min(...win.map((row) => row.l))) {
      lows.push([Math.max(...win.map((row) => row.h)) - bars[i]!.l, i])
    }
  }
  if (highs.length > 0) {
    lines.push(
      `局部高点（前后 ${w} 根内的最高价）：${highs
        .sort((p, q) => q[0] - p[0])
        .slice(0, 6)
        .sort((p, q) => p[1] - q[1])
        .map(([, i]) => `${bars[i]!.d} 价 ${f2(bars[i]!.h)}`)
        .join('；')}`,
    )
  }
  if (lows.length > 0) {
    lines.push(
      `局部低点（前后 ${w} 根内的最低价）：${lows
        .sort((p, q) => q[0] - p[0])
        .slice(0, 6)
        .sort((p, q) => p[1] - q[1])
        .map(([, i]) => `${bars[i]!.d} 价 ${f2(bars[i]!.l)}`)
        .join('；')}`,
    )
  }
  const crosses: string[] = []
  for (let i = a + 1; i <= b; i++) {
    if (ma60[i] === null || ma60[i - 1] === null || ma60[i] === undefined || ma60[i - 1] === undefined) continue
    const now = closes[i]! >= ma60[i]!
    const before = closes[i - 1]! >= ma60[i - 1]!
    if (now !== before) crosses.push(`${bars[i]!.d} ${now ? '收盘站上 M60' : '收盘跌破 M60'}`)
  }
  if (crosses.length > 0) lines.push(`收盘与 M60 的上下关系变化：${crosses.slice(0, 10).join('；')}`)
  if (ma20[b] !== null && ma20[b] !== undefined) {
    let tail = `最后一天 ${bars[b]!.d}：收盘 ${f2(closes[b]!)}，M20 ${f2(ma20[b]!)}（${closes[b]! >= ma20[b]! ? '上方' : '下方'} ${Math.abs((closes[b]! / ma20[b]! - 1) * 100).toFixed(1)}%）`
    if (ma60[b] !== null && ma60[b] !== undefined) {
      tail += `，M60 ${f2(ma60[b]!)}（${closes[b]! >= ma60[b]! ? '上方' : '下方'} ${Math.abs((closes[b]! / ma60[b]! - 1) * 100).toFixed(1)}%）`
    }
    lines.push(tail)
  }
  if (events.length > 0) lines.push(`已知事件：${events.map((event) => `${event.date} ${event.label}`).join('；')}`)
  if (input.rows) {
    const from = Math.max(a, b - 89)
    lines.push(`逐日数据${from > a ? `（区间太长，只列最后 ${b - from + 1} 根，要看更早的把 from/to 收窄）` : ''}：`)
    lines.push('日期 开 高 低 收 涨跌 量(万手) 量比 M20 M60')
    for (let i = from; i <= b; i++) {
      const x = volx(i)
      lines.push(
        [
          bars[i]!.d,
          f2(bars[i]!.o),
          f2(bars[i]!.h),
          f2(bars[i]!.l),
          f2(bars[i]!.c),
          pctText(chg(i)),
          (bars[i]!.v / 10000).toFixed(1),
          x === null ? '—' : x.toFixed(1),
          ma20[i] === null || ma20[i] === undefined ? '—' : f2(ma20[i]!),
          ma60[i] === null || ma60[i] === undefined ? '—' : f2(ma60[i]!),
        ].join(' '),
      )
    }
  }
  return { ok: true, text: lines.join('\n'), from: bars[a]!.d, to: bars[b]!.d }
}
