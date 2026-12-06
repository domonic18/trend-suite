'use client'

import {
  productionWorkspaceResponse,
  syncQuotesResponse,
  type ProductionWorkspaceView,
  type SyncQuotesResponse,
} from '@trend-suite/contracts'
import { apiRequest } from '@/features/lib/http'

/** 制作工作区（节行：状态 + 产物计数 + 节运行态 + 总体进度），生产活跃时 3 秒轮询。 */
export async function getProductionWorkspace(
  courseId: string,
): Promise<ProductionWorkspaceView> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/production`)
  return productionWorkspaceResponse.parse(data).workspace
}

/**
 * 直连同步节行情（右栏 K 线页签「同步行情」）：不经 Agent 工作流，直接拉行情源
 * 写缓存并回显——教师当场看到 K 线，不等一轮对话与任务重投。
 */
export async function syncSectionQuotes(
  courseId: string,
  sectionId: string,
): Promise<SyncQuotesResponse> {
  const data = await apiRequest<unknown>(
    `/v1/admin/content/courses/${courseId}/production/sections/${sectionId}/quotes/sync`,
    { method: 'POST' },
  )
  return syncQuotesResponse.parse(data)
}

