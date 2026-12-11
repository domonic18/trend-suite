import { useEffect, useRef, useState } from 'react'
import { hintOf, liveSignature, SILENT_HINT_MS } from './tool-hints'
import type { AgentStream } from './useAgentStream'

/** 计时步进：1s 一拍驱动重渲染，比对静默签名。 */
const SILENT_TICK_MS = 1_000

/**
 * 定向静默心跳（arch/08 §6）：live 在途但内容签名静默 ≥2.5s → 按当前在途
 * 工序给定向提示（产物完成后去哪）；有动静（流式正文/思考/工具收口）或
 * 未登记的短工序返回 null（保持「正在处理」）。1s 步进重渲染驱动计时。
 */
export function useSilentHint(live: AgentStream['live'], active: boolean): string | null {
  const sig = liveSignature(live)
  const sinceRef = useRef(Date.now())
  const sigRef = useRef(sig)
  const [, setTick] = useState(0)
  useEffect(() => {
    if (sigRef.current !== sig) {
      sigRef.current = sig
      sinceRef.current = Date.now()
    }
  }, [sig])
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setTick((n) => n + 1), SILENT_TICK_MS)
    return () => clearInterval(timer)
  }, [active])
  if (!active || Date.now() - sinceRef.current < SILENT_HINT_MS) return null
  const running = live?.tools.filter((tool) => tool.status === 'running').at(-1)
  return running ? hintOf(running.name) : null
}
