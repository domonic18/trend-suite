import { useSyncExternalStore } from 'react'
import type { StudentQaContext } from '@trend-suite/contracts'
import type { CoachStudyContextRequest } from '../shared/model.js'
import { apiRequest } from './api.js'

/**
 * 课程学习主面板与右栏/会话之间的本机共享状态（模块级、随页面存活，不落盘）：
 * - openRequest：引用芯片/最近知识点等入口请求「切到课程面板并定位到某节/某片段」；
 * - authEpoch：右栏与主面板任一处完成登录/登出后通知另一边重读；
 * - 学习位置：上次打开的节与每节观看位置（同步全局学习上下文的输入）。
 */

export interface CourseJump {
  number: number
  label: string
  segmentId: string
}

export interface CourseOpenTarget {
  courseId?: string
  sectionId?: string
  jump?: CourseJump
}

export interface CourseOpenRequest extends CourseOpenTarget {
  seq: number
}

export interface CourseStoreSnapshot {
  openRequest: CourseOpenRequest | null
  authEpoch: number
}

let snapshot: CourseStoreSnapshot = { openRequest: null, authEpoch: 0 }
let openSeq = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function subscribeCourseStore(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getCourseStoreSnapshot(): CourseStoreSnapshot {
  return snapshot
}

export function useCourseStore(): CourseStoreSnapshot {
  return useSyncExternalStore(subscribeCourseStore, getCourseStoreSnapshot, getCourseStoreSnapshot)
}

/** 请求切到课程面板并打开目标节（可带引用片段定位）。 */
export function requestOpenCourse(target: CourseOpenTarget): void {
  openSeq += 1
  snapshot = { ...snapshot, openRequest: { ...target, seq: openSeq } }
  emit()
}

/** 面板消费完一次打开请求后清掉，避免切回面板时重复定位。 */
export function consumeOpenRequest(seq: number): void {
  if (snapshot.openRequest?.seq !== seq) return
  snapshot = { ...snapshot, openRequest: null }
  emit()
}

export function bumpAuthEpoch(): void {
  snapshot = { ...snapshot, authEpoch: snapshot.authEpoch + 1 }
  emit()
}

export interface CourseLocation {
  courseId: string
  sectionId: string
}

let lastLocation: CourseLocation | null = null

export function rememberLocation(location: CourseLocation): void {
  lastLocation = { ...location }
}

export function getLastLocation(): CourseLocation | null {
  return lastLocation === null ? null : { ...lastLocation }
}

export function clearLastLocation(): void {
  lastLocation = null
}

const positions = new Map<string, number>()

function positionKey(courseId: string, sectionId: string): string {
  return `${courseId}/${sectionId}`
}

export function getStoredPosition(courseId: string, sectionId: string): number | undefined {
  return positions.get(positionKey(courseId, sectionId))
}

export function setStoredPosition(courseId: string, sectionId: string, positionMs: number): void {
  positions.set(positionKey(courseId, sectionId), Math.max(0, Math.round(positionMs)))
}

const watched = new Map<string, Set<string>>()

export function markWatched(courseId: string, sectionId: string, segmentId: string): void {
  const key = positionKey(courseId, sectionId)
  let set = watched.get(key)
  if (set === undefined) {
    set = new Set()
    watched.set(key, set)
  }
  set.add(segmentId)
}

export function countWatched(
  courseId: string,
  sectionId: string,
  segmentIds: readonly string[],
): number {
  const set = watched.get(positionKey(courseId, sectionId))
  if (set === undefined) return 0
  return segmentIds.filter((id) => set.has(id)).length
}

export function clearStoredPositions(): void {
  positions.clear()
  watched.clear()
}

/** 同步全局学习上下文到 Host（无 sessionId → 进程内活动上下文；不落盘、不上云）。 */
export function postStudyContext(context: StudentQaContext | null): void {
  const body: CoachStudyContextRequest = { context }
  void apiRequest<{ ok: true }>('/study/context', { method: 'POST', body }).catch(() => undefined)
}
