'use client'

import {
  courseReadinessResponse,
  productionWorkspaceResponse,
  syncQuotesResponse,
  type CourseReadiness,
  type ProductionWorkspaceView,
  type SyncQuotesResponse,
} from '@trend-suite/contracts'
import { apiRequest } from '@/features/lib/http'

/** 制作工作区（节行：状态 + 产物计数 + 节运行态 + 总体进度），随对话流事件联动重取。 */
export async function getProductionWorkspace(
  courseId: string,
): Promise<ProductionWorkspaceView> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/production`)
  return productionWorkspaceResponse.parse(data).workspace
}

/** 发布就绪度（T15）：五道门禁按节聚合 + 待办数 + 内容指纹；只看已生产节。 */
export async function getCourseReadiness(courseId: string): Promise<CourseReadiness> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/readiness`)
  return courseReadinessResponse.parse(data).readiness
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

