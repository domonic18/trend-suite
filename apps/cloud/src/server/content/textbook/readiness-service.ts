import 'server-only'
import type { CourseReadiness, ReadinessBadge, SessionUser } from '@trend-suite/contracts'
import { getCourseForUser } from '@/server/content/service'
import { HttpError } from '@/server/lib/http'
import { checkCourseIntegrity } from './integrity'

/**
 * 发布就绪度（教师端需求 T15；arch/05 §12）：读侧直连，可见性口径同其他课程读接口
 * （教师只看自己的课，运营与管理员不限）。
 */

export async function getCourseReadiness(user: SessionUser, courseId: string): Promise<CourseReadiness> {
  await getCourseForUser(user, courseId)
  return checkCourseIntegrity(courseId)
}

/** 课程卡徽标批量取：单门课不可见 / 已删除只跳过那一门，不拖垮整批。 */
export async function getReadinessBadges(user: SessionUser, courseIds: string[]): Promise<ReadinessBadge[]> {
  const items = await Promise.all(
    [...new Set(courseIds)].map(async (courseId): Promise<ReadinessBadge | null> => {
      try {
        await getCourseForUser(user, courseId)
      } catch (err) {
        if (err instanceof HttpError && (err.status === 403 || err.status === 404)) return null
        throw err
      }
      const readiness = await checkCourseIntegrity(courseId)
      return {
        courseId,
        ready: readiness.ready,
        todoCount: readiness.todoCount,
        approval: readiness.approval,
      }
    }),
  )
  return items.filter((item): item is ReadinessBadge => item !== null)
}
