import React, { useEffect, useState } from 'react'
import type {
  StudentDeviceStartResponse,
} from '@trend-suite/contracts'
import type { CoachDevicePoll, CoachStatus } from '../shared/model.js'
import { apiRequest } from './api.js'
import { errorText, isUnavailable } from './errors.js'
import type { Translate } from './errors.js'
import { ErrorPanel } from './ui.js'
import { ExternalLinkIcon, SettingsIcon } from './icons.js'
import { qrSvg } from './qr.js'

class AuthFlowNotice extends Error {
  constructor(readonly kind: 'expired' | 'denied') {
    super(kind)
  }
}

export function AuthView({
  status,
  t,
  onSignedIn,
  onReload,
  notice,
}: {
  status: CoachStatus
  t: Translate
  onSignedIn: () => void
  onReload: () => void
  notice: unknown
}): React.ReactElement {
  const [device, setDevice] = useState<StudentDeviceStartResponse | null>(null)
  const [starting, setStarting] = useState(false)
  const [flowError, setFlowError] = useState<unknown>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [baseUrl, setBaseUrl] = useState(status.cloudBaseUrl)
  const [saving, setSaving] = useState(false)
  const [settingsError, setSettingsError] = useState<unknown>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setBaseUrl(status.cloudBaseUrl)
  }, [status.cloudBaseUrl])

  useEffect(() => {
    // 地址被配置编辑器更新后，旧地址的失败提示不再适用于新连接。
    setFlowError(null)
    setDevice(null)
    setSaved(false)
    setSettingsError(null)
  }, [status.cloudBaseUrl])

  useEffect(() => {
    if (device === null) return
    let stopped = false
    let timer: number | undefined
    let intervalMs = Math.max(device.interval, 1) * 1000
    const expiresAt = Date.now() + device.expiresIn * 1000

    const schedule = (delay: number): void => {
      if (stopped) return
      timer = window.setTimeout(() => void poll(), delay)
    }
    const poll = async (): Promise<void> => {
      if (stopped) return
      try {
        const result = await apiRequest<CoachDevicePoll>('/auth/device/poll', {
          method: 'POST',
          body: { deviceCode: device.deviceCode },
        })
        if (stopped) return
        if (result.status === 'approved') {
          onSignedIn()
          return
        }
        if (result.status === 'denied' || result.status === 'expired') {
          setDevice(null)
          setFlowError(new AuthFlowNotice(result.status))
          return
        }
        if (result.status === 'slow_down') {
          intervalMs = Math.max(intervalMs + 5000, (result.interval ?? 0) * 1000)
        } else if (result.interval !== undefined) {
          intervalMs = Math.max(result.interval, 1) * 1000
        }
        if (Date.now() >= expiresAt) {
          setDevice(null)
          setFlowError(new AuthFlowNotice('expired'))
          return
        }
        schedule(intervalMs)
      } catch (error) {
        if (stopped) return
        setDevice(null)
        setFlowError(error)
      }
    }
    schedule(intervalMs)
    return () => {
      stopped = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [device, onSignedIn])

  const start = async (): Promise<void> => {
    setFlowError(null)
    setStarting(true)
    try {
      const started = await apiRequest<StudentDeviceStartResponse>('/auth/device/start', {
        method: 'POST',
        body: {},
      })
      setDevice(started)
    } catch (error) {
      setFlowError(error)
    } finally {
      setStarting(false)
    }
  }

  const saveSettings = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    setSettingsError(null)
    setSaved(false)
    setSaving(true)
    try {
      await apiRequest<{ ok: true; cloudBaseUrl: string }>('/settings', {
        method: 'POST',
        body: { cloudBaseUrl: baseUrl },
      })
      setFlowError(null)
      setDevice(null)
      setSaved(true)
      onReload()
    } catch (error) {
      setSettingsError(error)
    } finally {
      setSaving(false)
    }
  }

  const activeError = flowError ?? notice
  const unavailable = isUnavailable(activeError) ? activeError : undefined
  const errorTitle =
    unavailable !== undefined ? t('login.unavailableTitle') : t('login.failedTitle')
  const errorMessage =
    activeError instanceof AuthFlowNotice
      ? activeError.kind === 'expired'
        ? t('login.expired')
        : t('login.denied')
      : unavailable !== undefined
        ? t('login.unavailableBody', { status: unavailable.status })
        : activeError === null || activeError === undefined
          ? undefined
          : errorText(activeError, t)

  return (
    <div className="tc-scroll">
      <div className="tc-auth">
        {status.configError ? (
          <div className="tc-errorPanel" role="status">
            <p className="tc-errorBody">{t('login.configError', { message: status.configError })}</p>
          </div>
        ) : null}

        {device === null ? (
          <div className="tc-authCard">
            <h2>{t('login.title')}</h2>
            <p>{t('login.body')}</p>
            <div className="tc-actions">
              <button
                type="button"
                className="tc-btn tc-btnPrimary"
                disabled={starting}
                onClick={() => void start()}
              >
                {starting ? <span className="tc-spinner tc-spinnerSm" aria-hidden="true" /> : null}
                {starting ? t('login.starting') : t('login.cta')}
              </button>
            </div>
          </div>
        ) : (
          <div className="tc-authCard" aria-live="polite">
            <h2>{t('login.waiting')}</h2>
            <div
              className="tc-authQr"
              role="img"
              aria-label={t('login.qrAlt')}
              dangerouslySetInnerHTML={{
                __html: qrSvg(device.verificationUriComplete ?? device.verificationUri),
              }}
            />
            <p>{t('login.qrHint')}</p>
            <div className="tc-authCode" aria-label={t('login.codeHint')}>{device.userCode}</div>
            <p>{t('login.codeHint')}</p>
            <div className="tc-authMeta">
              <span className="tc-spinner tc-spinnerSm" aria-hidden="true" />
              {t('login.waiting')}
            </div>
            <div className="tc-authFoot">
              <a
                className="tc-btn tc-btnPrimary"
                href={device.verificationUriComplete ?? device.verificationUri}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('login.open')}
                <ExternalLinkIcon size={14} />
              </a>
              <button
                type="button"
                className="tc-btn tc-btnQuiet tc-btnSmall"
                onClick={() => setDevice(null)}
              >
                {t('action.cancel')}
              </button>
            </div>
          </div>
        )}

        {activeError !== null && activeError !== undefined && errorMessage !== undefined ? (
          <ErrorPanel
            title={errorTitle}
            message={errorMessage}
            actionLabel={device === null ? t('action.regenerate') : undefined}
            onAction={device === null ? () => void start() : undefined}
          />
        ) : null}

        {status.canConfigure ? (
          <div className="tc-settings">
            <button
              type="button"
              className="tc-btn tc-btnQuiet tc-btnSmall"
              aria-expanded={showSettings}
              onClick={() => setShowSettings((value) => !value)}
            >
              <SettingsIcon size={13} /> {t('login.settings')}
            </button>
            {showSettings ? (
              <div className="tc-settingsBody">
                <p className="tc-hint">{t('login.settingsHint')}</p>
                <form onSubmit={(event) => void saveSettings(event)}>
                  <label className="tc-fieldLabel" htmlFor="tc-base-url">{t('login.baseUrl')}</label>
                  <input
                    id="tc-base-url"
                    className="tc-input"
                    type="url"
                    spellCheck={false}
                    autoCapitalize="none"
                    value={baseUrl}
                    onChange={(event) => setBaseUrl(event.target.value)}
                    disabled={saving}
                  />
                  <div className="tc-actions">
                    <button type="submit" className="tc-btn tc-btnSmall" disabled={saving}>
                      {saving ? t('settings.saving') : t('action.save')}
                    </button>
                    {saved ? <span className="tc-hint" role="status">{t('login.saved')}</span> : null}
                  </div>
                  {settingsError !== null ? (
                    <p className="tc-hint tc-error" role="alert">{errorText(settingsError, t)}</p>
                  ) : null}
                </form>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
