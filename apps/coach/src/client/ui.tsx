import React from 'react'
import type { Translate } from './errors.js'
import { AlertIcon } from './icons.js'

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
