'use client'

import {
  agentRunListResponse,
  agentRunTraceResponse,
  usageReportResponse,
  type AgentRunListResponse,
  type AgentRunTraceResponse,
  type AgentRunsQueryParams,
  type UsageQueryParams,
  type UsageReportResponse,
} from '@trend-suite/contracts'
import { getToken } from '@/features/accounts/session'
import { apiRequest } from '@/features/lib/http'

export type UsageQuery = Omit<UsageQueryParams, 'page' | 'pageSize'> & {
  page?: number
  pageSize?: number
}

export type AgentRunsQuery = Omit<AgentRunsQueryParams, 'limit'> & {
  limit?: number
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

function toRunsSearchParams(query: AgentRunsQuery): URLSearchParams {
  const sp = new URLSearchParams()
  const entries: Array<[string, string | number | undefined]> = [
    ['courseId', query.courseId],
    ['lane', query.lane],
    ['status', query.status],
    ['cursor', query.cursor],
    ['limit', query.limit],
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

export async function fetchAgentRuns(query: AgentRunsQuery): Promise<AgentRunListResponse> {
  const qs = toRunsSearchParams(query).toString()
  const data = await apiRequest<unknown>(qs ? `/v1/ops/runs?${qs}` : '/v1/ops/runs')
  return agentRunListResponse.parse(data)
}

export async function fetchAgentRunTrace(runId: string): Promise<AgentRunTraceResponse> {
  const data = await apiRequest<unknown>(`/v1/ops/runs/${encodeURIComponent(runId)}`)
  return agentRunTraceResponse.parse(data)
}

/** NDJSON 诊断日志下载（带会话令牌）。 */
export async function downloadAgentRunJsonl(runId: string): Promise<void> {
  const token = getToken()
  const res = await fetch(`/v1/ops/runs/${encodeURIComponent(runId)}?download=1`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
  if (!res.ok) throw new Error(`导出日志失败（${res.status}）`)
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const safeName = runId.replace(/[^a-zA-Z0-9_-]/g, '_')
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `run-${safeName}.jsonl`
  anchor.click()
  URL.revokeObjectURL(url)
}
