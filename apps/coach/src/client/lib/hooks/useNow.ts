import { useEffect, useState } from 'react'

/**
 * 相对时间标签的时间源：只在 enabled 时走时（默认 60s 一跳），菜单没开就不刷。
 * 打开菜单的那一刻先取一次当前时间，避免拿上一次的旧值渲染。
 */
export function useNow(enabled: boolean, intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [enabled, intervalMs])
  return now
}
