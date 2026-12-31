/**
 * 宿主（DSH）明暗主题的纯读取：DSH 主题插件把偏好写进
 * `html[data-ds-theme-source]`（light / dark / system）、把生效结果写进
 * `body[data-ds-dark-theme]`。`.tc-root` 用 `data-wb-theme` 暴露给
 * `@trend-suite/widgets` 的 artifact 主题桥（hostThemeOf 只认祖先上的值）。
 */

export type HostTheme = 'light' | 'dark'

export function resolveHostTheme(input: {
  dsThemeSource?: string | undefined
  dsDarkAttr: boolean
  prefersDark: boolean
}): HostTheme {
  if (input.dsThemeSource === 'dark') return 'dark'
  if (input.dsThemeSource === 'light') return 'light'
  if (input.dsDarkAttr) return 'dark'
  return input.prefersDark ? 'dark' : 'light'
}

export function readHostTheme(): HostTheme {
  if (typeof document === 'undefined') return 'light'
  const prefersDark = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
  return resolveHostTheme({
    dsThemeSource: document.documentElement.dataset.dsThemeSource,
    dsDarkAttr: document.body?.hasAttribute('data-ds-dark-theme') ?? false,
    prefersDark,
  })
}
