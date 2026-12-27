import type { StudentCitation, StudentNearestTopic } from '@trend-suite/contracts'

export type CoachJump =
  | { kind: 'citation'; citation: StudentCitation }
  | { kind: 'section'; topic: StudentNearestTopic }

type JumpListener = (jump: CoachJump) => void

/**
 * 对话区围栏芯片 → 右栏学习页的桥：芯片渲染在 DSH 聊天流里（不在 CoachApp 树内），
 * 点击先打开/前置右侧栏面板，再把跳转目标交给已挂载的 CoachApp；面板未挂载时暂存一次。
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
