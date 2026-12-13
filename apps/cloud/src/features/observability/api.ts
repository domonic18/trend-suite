'use client'

import {
  usageReportResponse,
  type UsageQueryParams,
  type UsageReportResponse,
} from '@trend-suite/contracts'
import { getToken } from '@/features/accounts/session'
import { apiRequest } from '@/features/lib/http'

export type UsageQuery = Omit<UsageQueryParams, 'page' | 'pageSize'> & {
  page?: number
  pageSize?: number
}

function toSearchParams(query: UsageQuery): URLSearchParams {
  const sp = new URLSearchParams()
  const entries: Array<[string, string | number | undefined]> = [
    ['from', query.from],
    ['to', query.to],
    ['courseId', query.courseId],
    ['taskKey', query.taskKey],
    ['model', query.model],
    ['source', query.source],
    ['status', query.status],
    ['page', query.page],
    ['pageSize', query.pageSize],
  ]
  for (const [key, value] of entries) {
    if (value !== undefined && value !== '') sp.set(key, String(value))
  }
  return sp
}

export async function fetchUsageReport(query: UsageQuery): Promise<UsageReportResponse> {
  const data = await apiRequest<unknown>(`/v1/ops/usage?${toSearchParams(query)}`)
  return usageReportResponse.parse(data)
}

/** CSV 下载走原生 fetch（带会话令牌），成功后触发浏览器保存。 */
export async function downloadUsageCsv(query: UsageQuery): Promise<void> {
  const token = getToken()
  const res = await fetch(`/v1/ops/usage?${toSearchParams(query)}&format=csv`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
  if (!res.ok) throw new Error(`导出失败（${res.status}）`)
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `usage-${query.from ?? '30d'}-${query.to ?? 'today'}.csv`
  anchor.click()
  URL.revokeObjectURL(url)
}
