'use client'

import { useCallback, useMemo, useRef } from 'react'

/**
 * 请求竞态守卫（评审改进）：取数回调里 `const seq = next()`，
 * 异步回来后 `if (!isLatest(seq)) return`——晚到的旧响应不再覆盖新状态。
 * 此前五个面板各自 useRef(0) 手写同一套序号比对。
 * 返回对象引用稳定（可安全放进 useCallback/useEffect 依赖）。
 */
export function useRequestSeq(): {
  next: () => number
  isLatest: (seq: number) => boolean
  /** 作废在途请求（不发起竞速，只让晚到的旧响应全部失效）。 */
  invalidate: () => void
} {
  const seqRef = useRef(0)
  const next = useCallback(() => ++seqRef.current, [])
  const isLatest = useCallback((seq: number) => seq === seqRef.current, [])
  const invalidate = useCallback(() => {
    seqRef.current += 1
  }, [])
  return useMemo(() => ({ next, isLatest, invalidate }), [next, isLatest, invalidate])
}
