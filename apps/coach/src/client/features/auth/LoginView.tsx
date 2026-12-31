import React, { useEffect, useState } from 'react'
import type { CoachStatus } from '../../../shared/model.js'
import { apiRequest } from '../../lib/api.js'
import { authRequestBody, validateAuthForm } from './auth-form.js'
import type { AuthMode } from './auth-form.js'
import { errorText, isUnavailable } from '../../lib/errors.js'
import type { Translate } from '../../lib/errors.js'
import { BrandMark, SettingsIcon } from '../../lib/icons.js'
import type { BrandThemeController } from '../shell/theme.js'
import { ErrorPanel } from '../../lib/ui.js'
import { ViewShell } from '../shell/ViewShell.js'

/**
 * 登录 / 注册页（未登录时的入口）：用户名 + 口令，页签就地切换，不用二维码 / 设备码。
 * 登录成功有权限进我的课程，未开通进未开通提示（由面板按 /courses 的 403 判定）。
 */
export function LoginView({
  t,
  status,
  appearance,
  notice,
  onSignedIn,
  onReload,
}: {
  t: Translate
  status: CoachStatus
  appearance: BrandThemeController | null
  /** 面板带入的提示（如登录过期）；用户切页签或重新提交后不再展示。 */
  notice: unknown
  onSignedIn: () => void
  onReload: () => void
}): React.ReactElement {
  const [mode, setMode] = useState<AuthMode>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [noticeDismissed, setNoticeDismissed] = useState(false)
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
    setFailure(null)
    setFieldError(null)
    setNoticeDismissed(false)
    setSaved(false)
    setSettingsError(null)
  }, [status.cloudBaseUrl])

  const switchMode = (next: AuthMode): void => {
    setMode(next)
    setFieldError(null)
    setFailure(null)
    setNoticeDismissed(true)
  }

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (submitting) return
    const form = { mode, username, password, confirm }
    const problem = validateAuthForm(form, t)
    setFieldError(problem)
    if (problem !== null) return
    setSubmitting(true)
    setFailure(null)
    try {
      await apiRequest(`/auth/${mode}`, { method: 'POST', body: authRequestBody(form) })
      // 成功后保持提交态：面板重读登录态期间本页仍在，避免再点一次。
      onSignedIn()
    } catch (error) {
      setFailure(error)
      setSubmitting(false)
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
      setFailure(null)
      setSaved(true)
      onReload()
    } catch (error) {
      setSettingsError(error)
    } finally {
      setSaving(false)
    }
  }

  const activeError = failure ?? (noticeDismissed ? null : notice)
  const unavailable = isUnavailable(activeError) ? activeError : undefined
  const errorMessage =
    unavailable !== undefined
      ? t('login.unavailableBody', { status: unavailable.status })
      : activeError === null || activeError === undefined
        ? undefined
        : errorText(activeError, t)

  return (
    <ViewShell t={t} appearance={appearance}>
      <main className="tc-login">
        <section className="tc-loginCard" aria-label={t('login.cardLabel')}>
          <BrandMark size={44} />
          <h1 className="tc-loginTitle">
            {mode === 'login' ? t('login.loginTitle') : t('login.registerTitle')}
          </h1>
          <p className="tc-loginSub">
            {mode === 'login' ? t('login.loginSub') : t('login.registerSub')}
          </p>

          <div className="tc-authTabs">
            <button
              type="button"
              className={`tc-authTab${mode === 'login' ? ' tc-authTabOn' : ''}`}
              aria-pressed={mode === 'login'}
              onClick={() => switchMode('login')}
            >
              {t('login.tabLogin')}
            </button>
            <button
              type="button"
              className={`tc-authTab${mode === 'register' ? ' tc-authTabOn' : ''}`}
              aria-pressed={mode === 'register'}
              onClick={() => switchMode('register')}
            >
              {t('login.tabRegister')}
            </button>
          </div>

          {errorMessage !== undefined ? (
            <ErrorPanel
              title={unavailable !== undefined ? t('login.unavailableTitle') : t('login.failedTitle')}
              message={errorMessage}
            />
          ) : null}

          <form className="tc-authForm" onSubmit={(event) => void submit(event)} noValidate>
            <label className="tc-field">
              <span className="tc-fieldLabel">{t('login.username')}</span>
              <input
                className="tc-input"
                type="text"
                name="username"
                autoComplete="username"
                spellCheck={false}
                autoCapitalize="none"
                value={username}
                placeholder={
                  mode === 'login' ? t('login.usernamePlaceholder') : t('login.registerPlaceholder')
                }
                disabled={submitting}
                onChange={(event) => setUsername(event.target.value)}
              />
              {mode === 'register' ? <span className="tc-fieldHint">{t('login.usernameHint')}</span> : null}
            </label>
            <label className="tc-field">
              <span className="tc-fieldLabel">{t('login.password')}</span>
              <input
                className="tc-input"
                type="password"
                name="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                placeholder={
                  mode === 'login' ? t('login.passwordPlaceholder') : t('login.passwordMin')
                }
                disabled={submitting}
                onChange={(event) => setPassword(event.target.value)}
              />
              {mode === 'register' ? <span className="tc-fieldHint">{t('login.passwordHint')}</span> : null}
            </label>
            {mode === 'register' ? (
              <label className="tc-field">
                <span className="tc-fieldLabel">{t('login.confirm')}</span>
                <input
                  className="tc-input"
                  type="password"
                  name="confirm"
                  autoComplete="new-password"
                  value={confirm}
                  placeholder={t('login.confirmPlaceholder')}
                  disabled={submitting}
                  onChange={(event) => setConfirm(event.target.value)}
                />
              </label>
            ) : null}
            {fieldError !== null ? (
              <p className="tc-fieldError" role="alert">
                {fieldError}
              </p>
            ) : null}
            <button type="submit" className="tc-authSubmit" disabled={submitting}>
              {submitting ? <span className="tc-spinner tc-spinnerSm" aria-hidden="true" /> : null}
              {mode === 'login' ? t('login.submitLogin') : t('login.submitRegister')}
            </button>
          </form>

          <p className="tc-authSwitch">
            <span>{mode === 'login' ? t('login.switchRegisterQ') : t('login.switchLoginQ')}</span>{' '}
            <button
              type="button"
              className="tc-llink"
              onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
            >
              {mode === 'login' ? t('login.switchRegisterCta') : t('login.switchLoginCta')}
            </button>
          </p>
        </section>

        {status.configError ? (
          <div className="tc-errorPanel" role="status">
            <p className="tc-errorBody">{t('login.configError', { message: status.configError })}</p>
          </div>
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

        <p className="tc-loginFoot">{t('login.foot')}</p>
      </main>
    </ViewShell>
  )
}
