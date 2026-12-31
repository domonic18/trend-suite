import { isCloudMediaPath } from '@trend-suite/contracts'
import type { StudentCourseListResponse, StudentPlaybackResponse, StudentSectionResponse } from '@trend-suite/contracts'
import { COACH_API_PREFIX } from '../shared/model.js'

/** 云端签发的是同源相对地址；插件页面在宿主源下，媒体地址改走 Host 媒体代理。 */
function proxiedMediaUrl(url: string): string {
  return isCloudMediaPath(url) ? `${COACH_API_PREFIX}/media${url}` : url
}

/** 学员目录：课程封面签名地址改走 Host 媒体代理（无封面原样保留）。 */
export function proxiedCourseList(response: StudentCourseListResponse): StudentCourseListResponse {
  return {
    courses: response.courses.map((course) =>
      typeof course.coverUrl === 'string' && course.coverUrl !== ''
        ? { ...course, coverUrl: proxiedMediaUrl(course.coverUrl) }
        : course,
    ),
  }
}

/** 节图示（关键帧 / 生成图 / 上传图）的签名地址改走 Host 媒体代理，内联 SVG 原样保留。 */
export function proxiedSectionResponse(response: StudentSectionResponse): StudentSectionResponse {
  return {
    section: {
      ...response.section,
      figures: response.section.figures.map((figure) => ({
        ...figure,
        url: figure.url === null ? null : proxiedMediaUrl(figure.url),
      })),
    },
  }
}

/** 播放地址同样走 Host 媒体代理，其他播放字段原样透传。 */
export function proxiedPlaybackResponse(response: StudentPlaybackResponse): StudentPlaybackResponse {
  return { playback: { ...response.playback, url: proxiedMediaUrl(response.playback.url) } }
}
