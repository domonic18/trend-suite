import React, { useEffect, useState } from 'react'
import type { Translate } from './errors.js'
import { readHostTheme, type HostTheme } from './hostTheme.js'
import { AlertIcon } from './icons.js'

/** 订阅 DSH 明暗主题变化（属性写进 html / body，外部切换时同步 .tc-root 的 data-wb-theme）。 */
export function useHostTheme(): HostTheme {
  const [theme, setTheme] = useState<HostTheme>(() => readHostTheme())
  useEffect(() => {
    const sync = (): void => setTheme(readHostTheme())
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ds-theme-source'] })
    if (document.body) observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
    media?.addEventListener('change', sync)
    return () => {
      observer.disconnect()
      media?.removeEventListener('change', sync)
    }
  }, [])
  return theme
}

export function LoadingLine({
  label,
  small = false,
}: {
  label: string
  small?: boolean
}): React.ReactElement {
  return (
    <div className="tc-loading" role="status">
      <span className={`tc-spinner${small ? ' tc-spinnerSm' : ''}`} aria-hidden="true" />
      <span>{label}</span>
    </div>
  )
}

export function ErrorPanel({
  title,
  message,
  actionLabel,
  onAction,
}: {
  title: string
  message: unknown
  actionLabel?: string | undefined
  onAction?: (() => void) | undefined
}): React.ReactElement {
  return (
    <div className="tc-errorPanel" role="alert">
      <p className="tc-errorTitle">
        <AlertIcon size={15} />
        {title}
      </p>
      <p className="tc-errorBody">{typeof message === 'string' ? message : String(message)}</p>
      {actionLabel !== undefined && onAction !== undefined ? (
        <div className="tc-actions">
          <button type="button" className="tc-btn tc-btnSmall" onClick={onAction}>
            {actionLabel}
          </button>
        </div>
      ) : null}
    </div>
  )
}

export function Footer({ t }: { t: Translate }): React.ReactElement {
  return (
    <div className="tc-foot">
      <AlertIcon size={13} />
      <span>{t('footer.disclaimer')}</span>
    </div>
  )
}
