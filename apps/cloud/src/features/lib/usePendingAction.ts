'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessageOf } from './useAsyncResource'

/**
 * 变更动作（提交 / 删除 / 启停 / 导出）：统一进行时与失败文案。
 *
 * - key 相同的动作在途时重复调用直接忽略（防连点），行级进行时用 isPending(key)。
 * - 失败不抛出：默认落进 error 由页面提示条展示；给了 onError 则由调用方接管
 *   （如表单弹窗要把错误显示在弹窗内），不再写进 error。返回是否成功。
 */
export type PendingAction = {
  /** 是否有任何动作在途。 */
  pending: boolean
  /** 指定 key 的动作是否在途。 */
  isPending: (key: string) => boolean
  /** 最近一次失败的原因；下一次 run 开始时清空。 */
  error: string | null
  clearError: () => void
  /** 由子组件回调上报失败时写入（如确认弹窗内部请求失败）。 */
  setError: (message: string | null) => void
  run: <T>(
    key: string,
    action: () => Promise<T>,
    options?: {
      errorMessage?: string
      /** 成功时收到 action 的返回值（如服务端给的提示文案）。 */
      onSuccess?: (value: T) => void
      /** 失败时由调用方展示错误（接管后不写进 error）。 */
      onError?: (message: string) => void
    },
  ) => Promise<boolean>
}

export function usePendingAction(): PendingAction {
  const [keys, setKeys] = useState<readonly string[]>([])
  const [error, setError] = useState<string | null>(null)
  const keysRef = useRef<readonly string[]>(keys)
  const mountedRef = useRef(true)

  useEffect(() => {
    keysRef.current = keys
  }, [keys])

  useEffect(
    () => () => {
      mountedRef.current = false
    },
    [],
  )

  const isPending = useCallback((key: string) => keys.includes(key), [keys])

  const run = useCallback<PendingAction['run']>(async (key, action, options = {}) => {
    if (keysRef.current.includes(key)) return false
    const next = [...keysRef.current, key]
    keysRef.current = next
    setKeys(next)
    setError(null)
    try {
      const value = await action()
      options.onSuccess?.(value)
      return true
    } catch (err) {
      const message = errorMessageOf(err, options.errorMessage ?? '操作失败')
      if (options.onError) options.onError(message)
      else if (mountedRef.current) setError(message)
      return false
    } finally {
      const rest = keysRef.current.filter((item) => item !== key)
      keysRef.current = rest
      if (mountedRef.current) setKeys(rest)
    }
  }, [])

  const clearError = useCallback(() => setError(null), [])

  return { pending: keys.length > 0, isPending, error, clearError, setError, run }
}
