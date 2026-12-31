import { useCallback, useEffect } from 'react'
import { ApiError } from '../../lib/api.js'
import { isAuthError } from '../../lib/errors.js'
import { resetChatStore } from '../chat/chat-store.js'
import { fetchCourses, fetchStatus, logout as logoutRequest } from './api.js'
import { bumpAuthEpoch, clearAccount, clearLastLocation, clearStoredPositions, loadAccount } from './courseStore.js'
import { useCourseStore } from './useCourseStore.js'
import { postStudyContext } from './api.js'
import type { PanelContext } from './panelContext.js'

export interface PanelSessionActions {
  onSignedIn: () => void
  onRefresh: () => void
  onRecheck: () => void
  onLogout: () => Promise<void>
  handleAuthFailure: (error: unknown) => boolean
}

/**
 * 会话：登录态与课程列表的读取、显式登录 / 登出 / 刷新 / 重新检查，
 * 以及鉴权与课程权限失败的统一出口。状态迁移在 panelState.ts 的 reducer。
 */
export function usePanelSession(ctx: PanelContext): PanelSessionActions {
  const { state, dispatch, resetSection } = ctx
  const { reloadToken } = state
  const { authEpoch } = useCourseStore()

  const leaveSignedInState = useCallback((notice: unknown): void => {
    dispatch({ type: 'session/left', notice })
    resetChatStore()
    clearAccount()
    postStudyContext(null)
    clearLastLocation()
    clearStoredPositions()
  }, [dispatch])

  const handleAuthFailure = useCallback(
    (error: unknown): boolean => {
      if (isAuthError(error)) {
        leaveSignedInState(error)
        return true
      }
      if (error instanceof ApiError && error.code === 'account_not_authorized') {
        // 课程权限被取消：登录态保留，离开课程并回未开通提示（重新检查后可再进入）。
        resetSection()
        dispatch({ type: 'auth/unauthorized', error })
        return true
      }
      return false
    },
    [leaveSignedInState, resetSection, dispatch],
  )

  // 登录态与课程列表；显式登录/登出、回列表都经 reloadToken 重读。
  useEffect(() => {
    let cancelled = false
    dispatch({ type: 'session/load' })
    void (async () => {
      try {
        const status = await fetchStatus()
        if (cancelled) return
        dispatch({ type: 'session/loaded', status })
        if (!status.signedIn) {
          dispatch({ type: 'courses/clear' })
          dispatch({ type: 'session/settled' })
          return
        }
        try {
          const list = await fetchCourses()
          if (cancelled) return
          dispatch({ type: 'courses/loaded', courses: list })
        } catch (failure) {
          if (cancelled) return
          if (!handleAuthFailure(failure)) dispatch({ type: 'courses/failed', error: failure })
        }
        if (!cancelled) dispatch({ type: 'session/settled' })
      } catch (error) {
        if (cancelled) return
        dispatch({ type: 'session/failed', error })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [reloadToken, authEpoch, handleAuthFailure, dispatch])

  const signedIn = state.status?.signedIn === true
  useEffect(() => {
    if (signedIn) void loadAccount()
  }, [signedIn, authEpoch, reloadToken])

  const handleSignedIn = useCallback((): void => {
    dispatch({ type: 'session/signedIn' })
    bumpAuthEpoch()
  }, [dispatch])

  const handleRefresh = useCallback((): void => {
    dispatch({ type: 'session/refresh' })
  }, [dispatch])

  /** 未开通提示的「重新检查」：清掉账号缓存后重读登录态与课程列表。 */
  const handleRecheck = useCallback((): void => {
    clearAccount()
    dispatch({ type: 'session/refresh' })
  }, [dispatch])

  const handleLogout = useCallback(async (): Promise<void> => {
    if (state.loggingOut) return
    dispatch({ type: 'logout/start' })
    try {
      await logoutRequest()
      leaveSignedInState(null)
      bumpAuthEpoch()
      dispatch({ type: 'session/refresh' })
    } catch (error) {
      if (!handleAuthFailure(error)) dispatch({ type: 'logout/failed', error })
    } finally {
      dispatch({ type: 'logout/done' })
    }
  }, [state.loggingOut, leaveSignedInState, handleAuthFailure, dispatch])

  return {
    onSignedIn: handleSignedIn,
    onRefresh: handleRefresh,
    onRecheck: handleRecheck,
    onLogout: handleLogout,
    handleAuthFailure,
  }
}

