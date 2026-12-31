/**
 * 浏览器侧展示格式化（features 共用）：数字 / 紧凑量 / 毫秒 / 百分比 /
 * 时刻 / 短时钟。纯函数单一实现——此前 observability 三面板与素材行
 * 各写一份，口径漂移无人知（评审教训：同一真相多个来源）。
 */

/** 整数人读（千分位）；null/undefined 给「—」（表格空位语义）。 */
export function formatNum(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return value.toLocaleString('en-US')
}

/** 大数紧凑：1.2M / 340K / 12.5K。 */
export function formatCompact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 10_000) return `${Math.round(value / 1_000)}K`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(value)
}

/** 毫秒耗时人读：872ms / 1.24s / 12.4s；null/undefined 给「—」。 */
export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—'
  if (ms >= 10_000) return `${(ms / 1000).toFixed(1)}s`
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`
  return `${ms}ms`
}

/** 百分比：≥10% 取整，<10% 留一位小数；分母非正给 0%。 */
export function formatPct(part: number, total: number): string {
  if (total <= 0) return '0%'
  const pct = (part / total) * 100
  return pct >= 10 ? `${Math.round(pct)}%` : `${pct.toFixed(1)}%`
}

/**
 * 时刻一律按 Asia/Shanghai 展示：模块级单例 Intl（别在调用处新建），
 * 取部件自行拼装，输出格式稳定为 `YYYY-MM-DD HH:mm[:ss]`。
 * 此前 formatDateTime 直接截 ISO 字符串（UTC），展示时刻与账本差 8 小时。
 */
const SHANGHAI_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

function shanghaiParts(iso: string): Record<string, string> | null {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  const parts: Record<string, string> = {}
  for (const part of SHANGHAI_FMT.formatToParts(date)) parts[part.type] = part.value
  return parts
}

/** ISO 时刻 → MM-DD HH:mm:ss（Asia/Shanghai）。 */
export function formatTime(iso: string): string {
  const p = shanghaiParts(iso)
  if (!p) return iso
  return `${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
}

/** ISO 时刻 → YYYY-MM-DD HH:mm（Asia/Shanghai；列表里的「创建 / 刷新于」口径）。 */
export function formatDateTime(iso: string): string {
  const p = shanghaiParts(iso)
  if (!p) return iso
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`
}

/** 秒 → m:ss（素材时长徽标口径；小时不进位，90 分钟显示 90:00）。 */
export function formatMinuteSecond(seconds: number): string {
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** 秒 → mm:ss（超过一小时给 h:mm:ss）；null 透传（素材列表占位语义）。 */
export function formatSeconds(seconds: number | null): string | null {
  if (seconds === null) return null
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

/** 毫秒时长的人话（聚合活动行的合计耗时列）：N 秒 / M 分 SS 秒。 */
export function formatDurationHuman(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  const rest = String(seconds % 60).padStart(2, '0')
  return `${minutes} 分 ${rest} 秒`
}
