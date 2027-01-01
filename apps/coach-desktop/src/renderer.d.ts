import type { CoachDesktopBridge } from './preload.cjs'

declare global {
  interface Window {
    coachDesktop: CoachDesktopBridge
  }
}

export {}
