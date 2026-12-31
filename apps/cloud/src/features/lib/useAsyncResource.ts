'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * 异步取数资源：一次声明换来 data / error / loading / refreshing / reload，
 * 面板不再各自手写「三个 state + 序号守卫 + load 回调 + useEffect」。
 *
 * - loader 用最新闭包（ref 跟随渲染更新），依赖只写「请求身份」deps——
 *   deps 变化即重新取数，loader 身份变化不会触发多余请求。
 * - 竞态：只有最后一次请求的结果会落地（与 useRequestSeq 同一判据）。
 * - deps 变化时默认清空旧数据回到骨架；keepPreviousData 保留旧数据只做刷新态
 *   （筛选器连续切换时不闪骨架）。手动 reload 永远保留旧数据。
 * - deps 必须是定长数组（React 钩子依赖的硬要求）。
 */
export type AsyncResource<T> = {
  data: T | null
  /** 最近一次失败的原因（已转成文案）；成功后清空。 */
  error: string | null
  /** 首次取数中（还没有任何 data）。 */
  loading: boolean
  /** 已有 data 的情况下重新取数。 */
  refreshing: boolean
  /** 手动重取（刷新按钮 / 重试）：保留旧数据。 */
  reload: () => void
  /** 关掉错误提示（保留当前数据）。 */
  clearError: () => void
  /** 就地改写（乐观更新 / 局部替换），不触发请求。 */
  setData: React.Dispatch<React.SetStateAction<T | null>>
}

export type AsyncResourceOptions = {
  /** 抛出的不是 Error 时的兜底文案。 */
  errorMessage?: string
  /** deps 变化时保留旧数据（只进入刷新态）。 */
  keepPreviousData?: boolean
  /** false 时不发请求（依赖的前置数据未就绪等）。 */
  enabled?: boolean
}

export function errorMessageOf(err: unknown, fallback = '加载失败'): string {
  return err instanceof Error && err.message ? err.message : fallback
}

export function useAsyncResource<T>(
  loader: () => Promise<T>,
  deps: readonly unknown[],
  options: AsyncResourceOptions = {},
): AsyncResource<T> {
  const { errorMessage = '加载失败', keepPreviousData = false, enabled = true } = options
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(enabled)
  const seqRef = useRef(0)
  const loaderRef = useRef(loader)

  useEffect(() => {
    loaderRef.current = loader
  })

  const fetchNow = useCallback(
    (reset: boolean) => {
      const seq = ++seqRef.current
      if (reset && !keepPreviousData) setData(null)
      setError(null)
      setPending(true)
      loaderRef.current().then(
        (value) => {
          if (seq !== seqRef.current) return
          setData(value)
          setError(null)
          setPending(false)
        },
        (err: unknown) => {
          if (seq !== seqRef.current) return
          setError(errorMessageOf(err, errorMessage))
          setPending(false)
        },
      )
    },
    [errorMessage, keepPreviousData],
  )

  useEffect(() => {
    if (!enabled) {
      seqRef.current += 1
      setPending(false)
      return
    }
    fetchNow(true)
    // 依赖只认「请求身份」deps；loader 走 ref，身份不变就不重取。
  }, [enabled, fetchNow, ...deps])

  // 卸载后晚到的响应直接丢弃。
  useEffect(
    () => () => {
      seqRef.current += 1
    },
    [],
  )

  const reload = useCallback(() => {
    if (enabled) fetchNow(false)
  }, [enabled, fetchNow])

  const clearError = useCallback(() => setError(null), [])

  return {
    data,
    error,
    loading: pending && data === null,
    refreshing: pending && data !== null,
    reload,
    clearError,
    setData,
  }
}
