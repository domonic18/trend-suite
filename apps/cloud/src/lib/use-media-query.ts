'use client'

import { useEffect, useLayoutEffect, useState } from 'react'

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

/**
 * matchMedia 订阅（断点单一真相在 lib/breakpoints.ts）。
 * 服务端与首帧恒 null——调用方对 null 渲染与 SSR 一致的占位，水合零风险；
 * 挂载后同步（layout effect，先于绘制）落为真实值，不闪帧。
 */
export function useMediaQuery(query: string): boolean | null {
  const [matches, setMatches] = useState<boolean | null>(null)
  useIsomorphicLayoutEffect(() => {
    const mq = window.matchMedia(query)
    const apply = () => setMatches(mq.matches)
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [query])
  return matches
}
