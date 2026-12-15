'use client'

import {
  courseListResponse,
  createCourseResponse,
  planAckResponse,
  planResponse,
  planView,
  conceptsResponse,
  readinessBatchResponse,
  type ConceptsResponse,
  type CourseSummaryView,
  type CourseView,
  type DraftOrigin,
  type PlanResponse,
  type PlanView,
  type ReadinessBadge,
  type TweakPlanRequest,
} from '@trend-suite/contracts'
import { apiRequest } from '@/features/lib/http'

export async function listCourses(): Promise<CourseSummaryView[]> {
  const data = await apiRequest<unknown>('/v1/admin/content/courses')
  return courseListResponse.parse(data).items
}

/** 课程卡就绪度徽标（T15）：只对全部节已生产完成的课批量取，≤50 门。 */
export async function getReadinessBadges(courseIds: string[]): Promise<ReadinessBadge[]> {
  const data = await apiRequest<unknown>('/v1/admin/content/courses/readiness/batch', {
    method: 'POST',
    body: JSON.stringify({ courseIds }),
  })
  return readinessBatchResponse.parse(data).items
}

/** 建课：可带上课程目标、人工目录先验与参与本次建设的素材（可跨课选用）。 */
export async function createCourse(input: {
  title: string
  goal?: string
  outlineText?: string
  assetIds?: string[]
}): Promise<CourseView> {
  const data = await apiRequest<unknown>('/v1/admin/content/courses', {
    method: 'POST',
    body: JSON.stringify({
      title: input.title,
      ...(input.goal ? { goal: input.goal } : {}),
      ...(input.outlineText ? { outlineText: input.outlineText } : {}),
      ...(input.assetIds && input.assetIds.length > 0 ? { assetIds: input.assetIds } : {}),
    }),
  })
  return createCourseResponse.parse(data).course
}

/** 课程改名。 */
export async function renameCourse(courseId: string, title: string): Promise<void> {
  await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}`, {
    method: 'PATCH',
    body: JSON.stringify({ title }),
  })
}

/** 删除课程：素材、方案、生产与对话线程一并删除，不可恢复。 */
export async function deleteCourse(courseId: string): Promise<void> {
  await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}`, { method: 'DELETE' })
}

// ---------------------------------------------------------------- 课程方案（迭代 3）

/** 当前方案 + 起草任务 + 已提交的目标与目录（轮询用）。 */
export async function getPlan(courseId: string): Promise<PlanResponse> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/plan`)
  return planResponse.parse(data)
}

/** 结构化微调：即时生效，版本 +1（不走 LLM）。 */
export async function tweakPlan(courseId: string, op: TweakPlanRequest): Promise<PlanView> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/plan/tweak`, {
    method: 'POST',
    body: JSON.stringify(op),
  })
  return planView.parse((data as { plan: unknown }).plan)
}

/** 确认大纲（大纲生成页的「确认大纲，开始制作」）：批准方案并进入制作（服务端确定性执行）。 */
export async function ackPlan(courseId: string): Promise<void> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/plan/ack`, {
    method: 'POST',
  })
  planAckResponse.parse(data)
}

/**
 * 大纲生成页直接触发起草（挑素材 / 重新生成，Sasan 式向导）：不入模型轮次，
 * 起草任务直接入队、留痕进方案线程；返回最新方案快照（省一次轮询首拉）。
 */
export async function draftPlan(
  courseId: string,
  input: { assetIds?: string[]; origin: DraftOrigin },
): Promise<PlanResponse> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/plan/draft`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return planResponse.parse(data)
}

/** 批准后落库的概念与依赖（只读）。 */
export async function listConcepts(courseId: string): Promise<ConceptsResponse> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/concepts`)
  return conceptsResponse.parse(data)
}
