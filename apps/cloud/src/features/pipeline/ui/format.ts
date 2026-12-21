/** 素材展示用的格式化（体积、时长、上传时间）。时长口径委托 features/lib/format。 */

import { formatSeconds } from '@/features/lib/format'

export function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`
  return `${(bytes / 1024).toFixed(1)} KiB`
}

/** 秒 → mm:ss（超过一小时给 h:mm:ss）；实现委托 features/lib/format。 */
export const formatDuration = formatSeconds

/** ISO 时间 → 「上传于 19:01」（当天只给时分）。 */
export function formatUploadedAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `上传于 ${hh}:${mm}`
}
