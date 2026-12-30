/**
 * 品牌主题宿主适配（纯逻辑，不依赖 React / DSH 包）。
 *
 * DSH 的持久化偏好只有内置三态（light / dark / system）；第三方主题 id 的
 * `setTheme` 只进程内生效（P15）。做法：内置偏好是持久真相，每次
 * `theme/change` 若发现偏好落回内置值（用户设置、宿主 adopt 回显）就映射到
 * 品牌主题 id；`system` 时由本模块自建 matchMedia 监听（宿主只在偏好为
 * `system` 时才跟系统，而被映射成品牌 id 后宿主不再跟）。
 *
 * 主色靛蓝：明亮 #4F46E5 / 暗黑 #818CF8。暗色下 hover 取更亮的 #A5B4FC——
 * on-color 深字落在 #6366F1 级的紫上只有 4.2:1，落在 #A5B4FC 上 9.3:1。
 */

export type AppearancePreference = 'light' | 'dark' | 'system'

export const BRAND_THEME_IDS = {
  light: 'trend-student-light',
  dark: 'trend-student-dark',
} as const

const LIGHT_TOKENS: Readonly<Record<string, string>> = {
  '--dsw-alias-bg-base': '#ffffff',
  '--dsw-alias-bg-layer-1': '#ffffff',
  '--dsw-alias-bg-layer-2': '#f0f0f2',
  '--dsw-alias-bg-layer-3': '#e3e3e6',
  '--dsw-alias-bg-module-platform': '#f7f7f8',
  '--dsw-alias-bg-overlay': '#ffffff',
  '--dsw-specific-sidebar-fill': '#f7f7f8',
  '--dsw-specific-input-major': '#ffffff',
  '--dsw-specific-bubble': '#f0f0f2',
  '--dsw-specific-bubble-highlight': '#e3e3e6',
  '--dsw-alias-border-l1': '#eeeef1',
  '--dsw-alias-border-l2': '#e4e4e8',
  '--dsw-alias-border-l3': '#e4e4e8',
  '--dsw-alias-border-l4': '#d0d0d5',
  '--dsw-alias-border-selected': '#4F46E5',
  '--dsw-alias-label-primary': '#0f1115',
  '--dsw-alias-label-secondary': '#454a52',
  '--dsw-alias-label-tertiary': '#61666b',
  '--dsw-alias-label-caption': '#8b9099',
  '--dsw-alias-label-dimmed': '#c4c7cc',
  '--dsw-alias-label-on-color': '#ffffff',
  '--dsw-alias-label-primary-foreground': '#ffffff',
  '--dsw-alias-label-primary-inverted': '#ffffff',
  '--dsw-alias-brand-primary': '#4F46E5',
  '--dsw-alias-brand-text': '#4338CA',
  '--dsw-alias-brand-primary-invert': '#ffffff',
  '--dsw-alias-button-primary-fill': '#4F46E5',
  '--dsw-alias-button-primary-hover': '#4338CA',
  '--dsw-alias-button-primary-dimmed': '#C7D2FE',
  '--dsw-alias-button-info-fill': '#4F46E5',
  '--dsw-alias-button-info-hover': '#4338CA',
  '--dsw-alias-button-elevated-fill': '#ffffff',
  '--dsw-alias-state-business-primary': '#4F46E5',
  '--dsw-alias-state-business-tertiary': 'rgba(79, 70, 229, 0.10)',
  '--dsw-alias-state-success-primary': '#0e9f6e',
  '--dsw-alias-state-warn-primary': '#b9821a',
  '--dsw-alias-state-error-primary': '#d94848',
  '--dsw-alias-link': '#4338CA',
  '--dsw-alias-interactive-bg-hover': 'rgba(15, 17, 21, 0.05)',
  '--dsw-alias-interactive-bg-active': 'rgba(15, 17, 21, 0.09)',
  '--dsw-alias-interactive-bg-hover-solid': '#f0f0f2',
  '--dsw-alias-interactive-bg-hover-accent': 'rgba(15, 17, 21, 0.12)',
  '--dsw-alias-card-fill': '#ffffff',
  '--dsw-alias-card-fill-hover': '#f7f7f8',
  '--dsw-alias-markdown-code-block': '#f7f7f8',
  '--dsw-alias-markdown-code-block-banner': '#f0f0f2',
  '--dsw-alias-markdown-inline-code': '#f0f0f2',
  '--dsw-alias-markdown-citation': '#e3e3e6',
  '--dsw-alias-scrollbar-bg-l1': '#d6d6da',
  '--dsw-alias-scrollbar-hover-l1': '#c4c4ca',
  '--dsw-alias-scrollbar-bg-l2': '#d6d6da',
  '--dsw-alias-scrollbar-hover-l2': '#c4c4ca',
  '--dsw-alias-tooltip-bg': '#0f1115',
  '--dsw-alias-toast-bg': '#0f1115',
}

const DARK_TOKENS: Readonly<Record<string, string>> = {
  '--dsw-alias-bg-base': '#151517',
  '--dsw-alias-bg-layer-1': '#26262a',
  '--dsw-alias-bg-layer-2': '#2c2c2e',
  '--dsw-alias-bg-layer-3': '#353638',
  '--dsw-alias-bg-module-platform': '#1b1b1c',
  '--dsw-alias-bg-overlay': '#26262a',
  '--dsw-specific-sidebar-fill': '#1b1b1c',
  '--dsw-specific-input-major': '#26262a',
  '--dsw-specific-bubble': '#2c2c2e',
  '--dsw-specific-bubble-highlight': '#353638',
  '--dsw-alias-border-l1': '#232325',
  '--dsw-alias-border-l2': '#2a2a2d',
  '--dsw-alias-border-l3': '#2a2a2d',
  '--dsw-alias-border-l4': '#3a3b3e',
  '--dsw-alias-border-selected': '#818CF8',
  '--dsw-alias-label-primary': '#f9fafb',
  '--dsw-alias-label-secondary': '#cfd3d6',
  '--dsw-alias-label-tertiary': '#adb2b8',
  '--dsw-alias-label-caption': '#81858c',
  '--dsw-alias-label-dimmed': '#4a4c52',
  '--dsw-alias-label-on-color': '#0F1222',
  '--dsw-alias-label-primary-foreground': '#0F1222',
  '--dsw-alias-label-primary-inverted': '#f9fafb',
  '--dsw-alias-brand-primary': '#818CF8',
  '--dsw-alias-brand-text': '#A5B4FC',
  '--dsw-alias-brand-primary-invert': '#0F1222',
  '--dsw-alias-button-primary-fill': '#818CF8',
  '--dsw-alias-button-primary-hover': '#A5B4FC',
  '--dsw-alias-button-primary-dimmed': '#3730A3',
  '--dsw-alias-button-info-fill': '#818CF8',
  '--dsw-alias-button-info-hover': '#A5B4FC',
  '--dsw-alias-button-elevated-fill': '#26262a',
  '--dsw-alias-state-business-primary': '#818CF8',
  '--dsw-alias-state-business-tertiary': 'rgba(129, 140, 248, 0.14)',
  '--dsw-alias-state-success-primary': '#4ade80',
  '--dsw-alias-state-warn-primary': '#e8b64c',
  '--dsw-alias-state-error-primary': '#ef5b5b',
  '--dsw-alias-link': '#A5B4FC',
  '--dsw-alias-interactive-bg-hover': 'rgba(255, 255, 255, 0.06)',
  '--dsw-alias-interactive-bg-active': 'rgba(255, 255, 255, 0.10)',
  '--dsw-alias-interactive-bg-hover-solid': '#2c2c2e',
  '--dsw-alias-interactive-bg-hover-accent': 'rgba(255, 255, 255, 0.18)',
  '--dsw-alias-card-fill': '#26262a',
  '--dsw-alias-card-fill-hover': '#2c2c2e',
  '--dsw-alias-markdown-code-block': '#1b1b1c',
  '--dsw-alias-markdown-code-block-banner': '#1b1b1c',
  '--dsw-alias-markdown-inline-code': '#2c2c2e',
  '--dsw-alias-markdown-citation': '#353638',
  '--dsw-alias-scrollbar-bg-l1': '#34343a',
  '--dsw-alias-scrollbar-hover-l1': '#404046',
  '--dsw-alias-scrollbar-bg-l2': '#34343a',
  '--dsw-alias-scrollbar-hover-l2': '#404046',
  '--dsw-alias-tooltip-bg': '#353638',
  '--dsw-alias-toast-bg': '#353638',
}

export const BRAND_THEMES = {
  light: {
    id: BRAND_THEME_IDS.light,
    colorScheme: 'light' as const,
    tokens: LIGHT_TOKENS,
  },
  dark: {
    id: BRAND_THEME_IDS.dark,
    colorScheme: 'dark' as const,
    tokens: DARK_TOKENS,
  },
}

export function isBuiltInPreference(id: string): id is AppearancePreference {
  return id === 'light' || id === 'dark' || id === 'system'
}

/** 把宿主当前偏好收敛为持久化三态（品牌 id → 对应明暗，未知值按明亮）。 */
export function normalizeDurable(preference: string): AppearancePreference {
  if (isBuiltInPreference(preference)) return preference
  if (preference === BRAND_THEME_IDS.dark) return 'dark'
  return 'light'
}

/** 持久偏好 + 系统明暗 → 应生效的品牌主题 id。 */
export function resolveBrandThemeId(preference: string, prefersDark: boolean): string {
  if (preference === 'dark') return BRAND_THEME_IDS.dark
  if (preference === 'light') return BRAND_THEME_IDS.light
  if (preference === 'system') return prefersDark ? BRAND_THEME_IDS.dark : BRAND_THEME_IDS.light
  if (preference === BRAND_THEME_IDS.dark) return BRAND_THEME_IDS.dark
  return BRAND_THEME_IDS.light
}

export function nextAppearance(preference: AppearancePreference): AppearancePreference {
  if (preference === 'light') return 'dark'
  if (preference === 'dark') return 'system'
  return 'light'
}

export interface ThemeSnapshotLike {
  preference: string
  active: { id: string; colorScheme: string }
}

export interface MediaQueryEventLike {
  matches: boolean
}

export interface MediaQueryListLike {
  matches: boolean
  addEventListener?: (type: 'change', handler: (event: MediaQueryEventLike) => void) => void
  removeEventListener?: (type: 'change', handler: (event: MediaQueryEventLike) => void) => void
  addListener?: (handler: (event: MediaQueryEventLike) => void) => void
  removeListener?: (handler: (event: MediaQueryEventLike) => void) => void
}

export interface BrandThemeHost {
  getTheme: () => ThemeSnapshotLike
  setTheme: (id: string) => void
  subscribe: (handler: (snapshot: ThemeSnapshotLike) => void) => () => void
  matchMedia?: (query: string) => MediaQueryListLike | null
}

export interface BrandThemeController {
  /** 持久化三态偏好（内置偏好是持久真相）。 */
  getDurable: () => AppearancePreference
  subscribe: (listener: () => void) => () => void
  /** 写入内置偏好（宿主持久化），映射层随后切到品牌主题。 */
  setAppearance: (preference: AppearancePreference) => void
  cycleAppearance: () => void
  dispose: () => void
}

const DARK_QUERY = '(prefers-color-scheme: dark)'

export function createBrandThemeController(host: BrandThemeHost): BrandThemeController {
  const mql = host.matchMedia ? host.matchMedia(DARK_QUERY) : null
  const prefersDark = (): boolean => mql?.matches === true

  let durable: AppearancePreference = normalizeDurable(host.getTheme().preference)
  const listeners = new Set<() => void>()
  const emit = (): void => {
    for (const listener of listeners) listener()
  }

  const applyResolved = (): void => {
    const resolved = resolveBrandThemeId(durable, prefersDark())
    if (host.getTheme().preference !== resolved) host.setTheme(resolved)
  }

  const onThemeChange = (snapshot: ThemeSnapshotLike): void => {
    const preference = snapshot.preference
    if (isBuiltInPreference(preference)) {
      // 宿主写入了内置偏好（用户设置 / adopt 回显）：它是持久真相，再映射到品牌主题。
      if (preference !== durable) {
        durable = preference
        emit()
      }
      applyResolved()
      return
    }
    // 品牌主题生效中：可能系统明暗已变（system），对齐一次。
    applyResolved()
  }

  const off = host.subscribe(onThemeChange)
  applyResolved()

  const onMediaChange = (event: MediaQueryEventLike): void => {
    if (durable !== 'system') return
    const resolved = resolveBrandThemeId('system', event.matches)
    if (host.getTheme().preference !== resolved) host.setTheme(resolved)
  }
  if (mql?.addEventListener) mql.addEventListener('change', onMediaChange)
  else mql?.addListener?.(onMediaChange)

  return {
    getDurable: () => durable,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setAppearance: (preference) => {
      host.setTheme(preference)
    },
    cycleAppearance: () => {
      host.setTheme(nextAppearance(durable))
    },
    dispose: () => {
      off()
      if (mql?.removeEventListener) mql.removeEventListener('change', onMediaChange)
      else mql?.removeListener?.(onMediaChange)
      listeners.clear()
    },
  }
}
