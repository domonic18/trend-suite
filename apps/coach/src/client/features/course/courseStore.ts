import { useSyncExternalStore } from 'react'
import type { SessionUser, StudentQaContext } from '@trend-suite/contracts'
import type { CoachStudyContextRequest } from '../../../shared/model.js'
import { ApiError, apiRequest } from '../../lib/api.js'

/**
 * 课程学习主面板与右栏/会话之间的本机共享状态（模块级、随页面存活，不落盘）：
 * - openRequest：引用芯片/最近知识点等入口请求「切到课程面板并定位到某节/某片段」；
 * - authEpoch：右栏与主面板任一处完成登录/登出后通知另一边重读；
 * - account：当前登录学员（课程页头部账号芯片 / 对话面品牌栏头像），按 authEpoch 幂等加载；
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
  account: SessionUser | null
}

let snapshot: CourseStoreSnapshot = { openRequest: null, authEpoch: 0, account: null }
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
  snapshot = { ...snapshot, authEpoch: snapshot.authEpoch + 1, account: null }
  accountLoad = { epoch: -1, authFailed: false, promise: null }
  emit()
}

interface AccountLoadState {
  /** 已结算到哪个 authEpoch（-1 = 从未）。 */
  epoch: number
  /** 本代次鉴权类失败：置空且不再重试（登录态变了才重来）。 */
  authFailed: boolean
  promise: Promise<SessionUser | null> | null
}

let accountLoad: AccountLoadState = { epoch: -1, authFailed: false, promise: null }

/**
 * 加载当前学员（`GET /account`），按 authEpoch 幂等：同一登录代次只发一次请求，
 * 成功后缓存；鉴权类失败（过期 / 设备不匹配 / 未登录 / 未授权）本代次不再重试，
 * 瞬时错误（网络）允许下次调用再试。永不 reject。
 */
export function loadAccount(): Promise<SessionUser | null> {
  if (snapshot.account !== null) return Promise.resolve(snapshot.account)
  if (accountLoad.epoch !== snapshot.authEpoch) {
    accountLoad = { epoch: snapshot.authEpoch, authFailed: false, promise: null }
  }
  if (accountLoad.authFailed) return Promise.resolve(null)
  if (accountLoad.promise !== null) return accountLoad.promise
  const epoch = snapshot.authEpoch
  const promise = apiRequest<{ user: SessionUser }>('/account')
    .then((result) => {
      if (snapshot.authEpoch !== epoch) return null
      snapshot = { ...snapshot, account: result.user }
      emit()
      return result.user
    })
    .catch((error: unknown) => {
      if (error instanceof ApiError && ACCOUNT_AUTH_ERROR_CODES.has(error.code)) {
        accountLoad.authFailed = true
      }
      return null
    })
  accountLoad.promise = promise
  void promise.then(() => {
    if (accountLoad.promise === promise) accountLoad.promise = null
  })
  return promise
}

const ACCOUNT_AUTH_ERROR_CODES: ReadonlySet<string> = new Set([
  'auth_expired',
  'device_mismatch',
  'not_signed_in',
  'account_not_authorized',
])

/** 登出 / 鉴权失败时清掉账号芯片与缓存。 */
export function clearAccount(): void {
  accountLoad = { epoch: -1, authFailed: false, promise: null }
  if (snapshot.account === null) return
  snapshot = { ...snapshot, account: null }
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
