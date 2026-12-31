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
import { apiDownload, apiRequest } from '@/features/lib/http'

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

/** CSV 导出：带会话令牌取 Blob，成功后触发浏览器保存。 */
export async function downloadUsageCsv(query: UsageQuery): Promise<void> {
  await apiDownload(
    `/v1/ops/usage?${toSearchParams(query)}&format=csv`,
    `usage-${query.from ?? '30d'}-${query.to ?? 'today'}.csv`,
  )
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

/** NDJSON 诊断日志导出。 */
export async function downloadAgentRunJsonl(runId: string): Promise<void> {
  const safeName = runId.replace(/[^a-zA-Z0-9_-]/g, '_')
  await apiDownload(`/v1/ops/runs/${encodeURIComponent(runId)}?download=1`, `run-${safeName}.jsonl`)
}
