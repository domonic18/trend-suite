import { useEffect, useState } from 'react'
import type { StudentBillingSummaryResponse } from '@trend-suite/contracts'
import { fetchBillingSummary } from './api.js'

/**
 * 问答额度摘要。读取失败一律静默——额度只是辅助信息，不能影响对话与账号菜单。
 */

/** enabled 为真时读取；deps 变化时重读（如「回答完成数」「额度耗尽」）。 */
export function useBillingSummary(
  enabled: boolean,
  deps: readonly unknown[] = [],
): StudentBillingSummaryResponse | null {
  const [summary, setSummary] = useState<StudentBillingSummaryResponse | null>(null)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    fetchBillingSummary()
      .then((response) => {
        if (!cancelled) setSummary(response)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [enabled, ...deps])
  return summary
}

/** 首次 enabled 时读取一次，取到之后不再重复请求（账号菜单展开时懒取余额）。 */
export function useBillingSummaryOnce(enabled: boolean): StudentBillingSummaryResponse | null {
  const [summary, setSummary] = useState<StudentBillingSummaryResponse | null>(null)
  useEffect(() => {
    if (!enabled || summary !== null) return
    let cancelled = false
    fetchBillingSummary()
      .then((response) => {
        if (!cancelled) setSummary(response)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [enabled, summary])
  return summary
}
