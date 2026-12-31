import type {
  SessionUser,
  StudentCourseListResponse,
  StudentCourseOutline,
  StudentCourseOutlineResponse,
  StudentCourseSummary,
  StudentPlaybackRequest,
  StudentPlaybackResponse,
  StudentProgress,
  StudentProgressResponse,
  StudentQaContext,
  StudentSection,
  StudentSectionResponse,
} from '@trend-suite/contracts'
import type { CoachStatus, CoachStudyContextRequest } from '../../../shared/model.js'
import { apiRequest } from '../../lib/api.js'

/**
 * 课程域的 Host BFF 端点：组件与 hook 只调这里的函数，不自己拼路径。
 * 路径、请求体与响应拆包各只写一遍；云端返回一律是 packages/contracts 的形状。
 */

export const fetchStatus = (): Promise<CoachStatus> => apiRequest<CoachStatus>('/status')

export const fetchAccount = async (): Promise<SessionUser> =>
  (await apiRequest<{ user: SessionUser }>('/account')).user

export const logout = async (): Promise<void> => {
  await apiRequest<{ ok: true }>('/auth/logout', { method: 'POST' })
}

export const fetchCourses = async (): Promise<StudentCourseSummary[]> =>
  (await apiRequest<StudentCourseListResponse>('/courses')).courses

export const fetchOutline = async (courseId: string): Promise<StudentCourseOutline> =>
  (await apiRequest<StudentCourseOutlineResponse>(`/courses/${encodeURIComponent(courseId)}`)).course

/** 只带 sectionId 的打开目标（相邻知识点）用 courseId 帮云端定位所属课程。 */
export const fetchSection = async (sectionId: string, courseId?: string): Promise<StudentSection> => {
  const query = courseId === undefined ? '' : `?courseId=${encodeURIComponent(courseId)}`
  return (await apiRequest<StudentSectionResponse>(`/sections/${encodeURIComponent(sectionId)}${query}`)).section
}

export const requestPlayback = async (
  sectionId: string,
  request: StudentPlaybackRequest,
): Promise<StudentPlaybackResponse['playback']> =>
  (
    await apiRequest<StudentPlaybackResponse>(`/sections/${encodeURIComponent(sectionId)}/playback`, {
      method: 'POST',
      body: request,
    })
  ).playback

export const reportProgress = async (
  courseId: string,
  sectionId: string,
  positionMs: number,
): Promise<StudentProgress> =>
  (await apiRequest<StudentProgressResponse>('/progress', { method: 'POST', body: { courseId, sectionId, positionMs } }))
    .progress

/** 同步全局学习上下文到 Host（无 sessionId → 进程内活动上下文；不落盘、不上云）。 */
export const postStudyContext = (context: StudentQaContext | null): void => {
  const body: CoachStudyContextRequest = { context }
  void apiRequest<{ ok: true }>('/study/context', { method: 'POST', body }).catch(() => undefined)
}
