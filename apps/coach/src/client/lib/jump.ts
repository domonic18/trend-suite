import type { StudentCitation, StudentNearestTopic } from '@trend-suite/contracts'

export type CoachJump =
  | { kind: 'citation'; citation: StudentCitation }
  | { kind: 'section'; topic: StudentNearestTopic }

type JumpListener = (jump: CoachJump) => void

/**
 * 对话区围栏芯片 → 课程学习主面板的桥：芯片渲染在 DSH 聊天流里（不在插件组件树内），
 * 点击先切到课程主面板，再把跳转目标交给订阅方；尚无订阅方时暂存一次。
 */
let openPanel: (() => void) | undefined
let listener: JumpListener | undefined
let queued: CoachJump | undefined

export function setCoachPanelOpener(opener: () => void): void {
  openPanel = opener
}

export function requestCoachJump(jump: CoachJump): void {
  openPanel?.()
  if (listener !== undefined) {
    listener(jump)
    return
  }
  queued = jump
}

export function subscribeCoachJump(next: JumpListener): () => void {
  listener = next
  const pending = queued
  queued = undefined
  if (pending !== undefined) next(pending)
  return () => {
    if (listener === next) listener = undefined
  }
}
