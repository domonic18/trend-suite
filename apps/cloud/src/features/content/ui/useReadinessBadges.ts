'use client'

import { useEffect, useState } from 'react'
import type { CourseSummaryView, ReadinessBadge } from '@trend-suite/contracts'
import { getReadinessBadges } from '../api'

/**
 * 课程卡就绪度徽标（T15）：只对全课生产完成的课批量取（其余课还没有可判定的节），
 * 模块级 60s 缓存——列表反复刷新、切页回来不重复打接口；取不到就静默（徽标是
 * 辅助信息，不抢课程列表本身的错误位）。
 */

const CACHE_TTL_MS = 60_000
const cache = new Map<string, { badge: ReadinessBadge; at: number }>()

export function useReadinessBadges(courses: CourseSummaryView[]): Map<string, ReadinessBadge> {
  const [badges, setBadges] = useState<Map<string, ReadinessBadge>>(() => new Map())
  const doneIds = courses
    .filter((course) => course.sectionCount > 0 && course.doneSectionCount === course.sectionCount)
    .map((course) => course.id)
  const key = doneIds.join(',')

  // 依赖用 join 后的 key 而非 doneIds 数组：courses 每次渲染都是新引用，按数组会重跑。
  useEffect(() => {
    if (doneIds.length === 0) return
    const now = Date.now()
    const fresh: ReadinessBadge[] = []
    const missing: string[] = []
    for (const courseId of doneIds) {
      const hit = cache.get(courseId)
      if (hit && now - hit.at < CACHE_TTL_MS) fresh.push(hit.badge)
      else missing.push(courseId)
    }
    const apply = (items: ReadinessBadge[]) => {
      if (items.length === 0) return
      setBadges((prev) => {
        const next = new Map(prev)
        for (const item of items) next.set(item.courseId, item)
        return next
      })
    }
    apply(fresh)
    if (missing.length === 0) return
    let stale = false
    getReadinessBadges(missing.slice(0, 50))
      .then((items) => {
        const at = Date.now()
        for (const item of items) cache.set(item.courseId, { badge: item, at })
        if (!stale) apply(items)
      })
      .catch(() => undefined)
    return () => {
      stale = true
    }
  }, [key])

  return badges
}
