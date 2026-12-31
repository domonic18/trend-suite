'use client'

import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { CourseSummaryView } from '@trend-suite/contracts'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { listCourses } from '../api'

/**
 * 课程列表：侧栏、阶段轨与课程卡共用一份。
 *
 * 放在 (console)/workbench 的 layout 里，路由切换不卸载 →
 * 切课、切阶段不再重新拉列表。刷新走 useAsyncResource 的 reload：
 * 已有列表不清空（改名 / 删除后不闪骨架）。
 */

type CoursesState = {
  courses: CourseSummaryView[]
  loading: boolean
  error: string | null
  /** 重新拉一次课程列表（保留当前列表直到新数据到）。 */
  refresh: () => void
}

const CoursesContext = createContext<CoursesState | null>(null)

export function CoursesProvider({ children }: { children: ReactNode }) {
  const resource = useAsyncResource(listCourses, [], { errorMessage: '课程列表加载失败' })

  const value = useMemo<CoursesState>(
    () => ({
      courses: resource.data ?? [],
      loading: resource.loading,
      error: resource.error,
      refresh: resource.reload,
    }),
    [resource],
  )

  return <CoursesContext.Provider value={value}>{children}</CoursesContext.Provider>
}

export function useCourses(): CoursesState {
  const value = useContext(CoursesContext)
  if (!value) throw new Error('useCourses 必须在 CoursesProvider 内使用')
  return value
}
