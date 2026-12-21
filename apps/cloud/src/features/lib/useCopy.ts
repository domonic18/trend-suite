'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * 剪贴板复制 + 「已复制」回执（此前 MCP 面板 / 运行轨迹 / 提示词浏览各写一份）。
 * copied 是最近一次成功复制的 key（调用方按 key 显示回执），ms 后自动清空；
 * 剪贴板权限受限时静默失败（copied 不变），不弹错。
 */
export function useCopy(resetMs = 1500): { copied: string | null; copy: (key: string, text: string) => Promise<boolean> } {
  const [copied, setCopied] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  const copy = useCallback(
    async (key: string, text: string) => {
      try {
        await navigator.clipboard.writeText(text)
        setCopied(key)
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => {
          setCopied((cur) => (cur === key ? null : cur))
        }, resetMs)
        return true
      } catch {
        return false
      }
    },
    [resetMs],
  )

  return { copied, copy }
}
