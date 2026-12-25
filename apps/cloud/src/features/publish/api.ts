'use client'

import {
  coursePublishResponse,
  courseSignoffResponse,
  courseUnpublishResponse,
  publishCourseDetailResponse,
  publishQueueResponse,
  type CoursePublishResponse,
  type CourseSignoffResponse,
  type CourseUnpublishResponse,
  type PublishCourseDetailResponse,
  type PublishQueueItem,
} from '@trend-suite/contracts'
import { apiRequest } from '@/features/lib/http'

export async function listPublishQueue(): Promise<PublishQueueItem[]> {
  const data = await apiRequest<unknown>('/v1/ops/publish/courses')
  return publishQueueResponse.parse(data).items
}

export async function getPublishCourseDetail(courseId: string): Promise<PublishCourseDetailResponse> {
  const data = await apiRequest<unknown>(`/v1/ops/publish/courses/${encodeURIComponent(courseId)}`)
  return publishCourseDetailResponse.parse(data)
}

export async function signOffCourse(
  courseId: string,
  fingerprint: string,
): Promise<CourseSignoffResponse> {
  const data = await apiRequest<unknown>(
    `/v1/ops/publish/courses/${encodeURIComponent(courseId)}/signoff`,
    { method: 'POST', body: JSON.stringify({ fingerprint }) },
  )
  return courseSignoffResponse.parse(data)
}

export async function publishCourse(
  courseId: string,
  fingerprint: string,
): Promise<CoursePublishResponse> {
  const data = await apiRequest<unknown>(
    `/v1/ops/publish/courses/${encodeURIComponent(courseId)}/publish`,
    { method: 'POST', body: JSON.stringify({ fingerprint }) },
  )
  return coursePublishResponse.parse(data)
}

export async function unpublishCourse(courseId: string): Promise<CourseUnpublishResponse> {
  const data = await apiRequest<unknown>(
    `/v1/ops/publish/courses/${encodeURIComponent(courseId)}/unpublish`,
    { method: 'POST' },
  )
  return courseUnpublishResponse.parse(data)
}
