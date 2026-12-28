import { ARTIFACT_HEIGHT_INITIAL, ARTIFACT_HEIGHT_MAX, ARTIFACT_HEIGHT_MIN, ARTIFACT_THEME_VARS } from '@trend-suite/contracts'

/**
 * 互动实验沙箱宿主的纯函数（arch/06 §11.1）：高度限幅、桥消息解析、主题与变量
 * 读取。ArtifactWidget 只做接线，判定逻辑全部在这里——可单测、不碰 DOM 副作用。
 */

/** 桥上报高度的限幅：180~1280 px（非有限值回落初始高度）。 */
export function clampArtifactHeight(height: number): number {
  if (!Number.isFinite(height)) return ARTIFACT_HEIGHT_INITIAL
  return Math.min(ARTIFACT_HEIGHT_MAX, Math.max(ARTIFACT_HEIGHT_MIN, Math.ceil(height)))
}

/** 只认 artifact:resize 且 height 为有限数字的消息；其余形状一律忽略。 */
export function parseArtifactResize(data: unknown): { height: number } | null {
  if (!data || typeof data !== 'object') return null
  const { type, height } = data as { type?: unknown; height?: unknown }
  if (type !== 'artifact:resize' || typeof height !== 'number' || !Number.isFinite(height)) return null
  return { height }
}

/** 宿主主题：最近 [data-wb-theme] 祖先的值；没有该属性时退回系统明暗偏好，仍无则按浅色。 */
export function hostThemeOf(el: Element | null, prefersDark = false): string {
  const value = el?.closest('[data-wb-theme]')?.getAttribute('data-wb-theme')
  if (value === 'dark' || value === 'light') return value
  return prefersDark ? 'dark' : 'light'
}

/** 按 ARTIFACT_THEME_VARS 从宿主元素的计算样式取非空值：缺失变量跳过，不造默认色。 */
export function readArtifactVars(el: Element | null): Record<string, string> {
  const vars: Record<string, string> = {}
  if (!el || typeof getComputedStyle !== 'function') return vars
  const style = getComputedStyle(el)
  for (const name of ARTIFACT_THEME_VARS) {
    const value = style.getPropertyValue(name).trim()
    if (value) vars[name] = value
  }
  return vars
}
