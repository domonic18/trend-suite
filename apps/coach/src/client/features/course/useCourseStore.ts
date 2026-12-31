import { useSyncExternalStore } from 'react'
import { getCourseStoreSnapshot, subscribeCourseStore } from './courseStore.js'
import type { CourseStoreSnapshot } from './courseStore.js'

/**
 * 课程面板的共享 store 在 React 里的订阅口。单独一个文件是为了让 courseStore.ts
 * 保持无 React 依赖：位置表 / 已看片段表 / 上次位置等纯逻辑可以脱离浏览器单测。
 */
export function useCourseStore(): CourseStoreSnapshot {
  return useSyncExternalStore(subscribeCourseStore, getCourseStoreSnapshot, getCourseStoreSnapshot)
}
