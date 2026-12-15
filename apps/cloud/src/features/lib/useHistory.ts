'use client'

import { useCallback, useMemo, useState } from 'react'

/**
 * 通用撤销栈（轻量编辑器用）：present 之外只留过去 / 未来两摞，上限 cap 条。
 * `undoCount` = 自上次 reset（保存成功）以来的改动笔数——顶栏「N 处未保存」的数据源。
 */
export function useHistory<T>(initial: T, options: { cap?: number } = {}) {
  const cap = options.cap ?? 50
  const [state, setState] = useState<{ past: T[]; present: T; future: T[] }>({
    past: [],
    present: initial,
    future: [],
  })

  const set = useCallback(
    (next: T | ((previous: T) => T)) => {
      setState((current) => {
        const value = typeof next === 'function' ? (next as (previous: T) => T)(current.present) : next
        if (value === current.present) return current
        return { past: [...current.past, current.present].slice(-cap), present: value, future: [] }
      })
    },
    [cap],
  )

  const undo = useCallback(() => {
    setState((current) => {
      const previous = current.past[current.past.length - 1]
      if (previous === undefined) return current
      return {
        past: current.past.slice(0, -1),
        present: previous,
        future: [current.present, ...current.future],
      }
    })
  }, [])

  const redo = useCallback(() => {
    setState((current) => {
      const [next, ...rest] = current.future
      if (next === undefined) return current
      return { past: [...current.past, current.present].slice(-cap), present: next, future: rest }
    })
  }, [cap])

  /** 保存成功 / 外部重取后重置：清空两摞，以服务端正文为新基线。 */
  const reset = useCallback((value: T) => {
    setState({ past: [], present: value, future: [] })
  }, [])

  return useMemo(
    () => ({
      present: state.present,
      set,
      undo,
      redo,
      reset,
      canUndo: state.past.length > 0,
      canRedo: state.future.length > 0,
      undoCount: state.past.length,
    }),
    [state, set, undo, redo, reset],
  )
}
