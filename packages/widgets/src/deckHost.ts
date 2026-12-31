import { DECK_HEIGHT_INITIAL, DECK_HEIGHT_MAX, DECK_HEIGHT_MIN } from '@trend-suite/contracts'

/**
 * 页版课件宿主的纯函数（arch/06 §14）：高度限幅与桥消息解析。
 * DeckFrame 只做接线，判定逻辑全部在这里——可单测、不碰 DOM 副作用。
 */

/** 桥上报高度的限幅：200~60000 px（非有限值回落初始高度）。 */
export function clampDeckHeight(height: number): number {
  if (!Number.isFinite(height)) return DECK_HEIGHT_INITIAL
  return Math.min(DECK_HEIGHT_MAX, Math.max(DECK_HEIGHT_MIN, Math.ceil(height)))
}

/** 只认 deck:resize 且 height 为有限数字的消息；其余形状一律忽略。 */
export function parseDeckResize(data: unknown): { height: number } | null {
  if (!data || typeof data !== 'object') return null
  const { type, height } = data as { type?: unknown; height?: unknown }
  if (type !== 'deck:resize' || typeof height !== 'number' || !Number.isFinite(height)) return null
  return { height }
}
