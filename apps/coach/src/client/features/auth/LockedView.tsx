import React from 'react'
import { ClockIcon } from '../../lib/icons.js'
import type { Translate } from '../../lib/errors.js'
import type { BrandThemeController } from '../shell/theme.js'
import { ViewShell } from '../shell/ViewShell.js'

/**
 * 未开通提示：已登录但账号还没有课程权限——不展示课程，友好提示联系管理员开通；
 * 开通后点「重新检查」重新读课程列表。
 */
export function LockedView({
  t,
  appearance,
  username,
  checking,
  loggingOut,
  onRecheck,
  onLogout,
}: {
  t: Translate
  appearance: BrandThemeController | null
  username: string
  checking: boolean
  loggingOut: boolean
  onRecheck: () => void
  onLogout: () => void
}): React.ReactElement {
  return (
    <ViewShell t={t} appearance={appearance}>
      <main className="tc-login">
        <section className="tc-loginCard" aria-label={t('locked.title')}>
          <span className="tc-lockedIcon" aria-hidden="true">
            <ClockIcon size={20} />
          </span>
          <h1 className="tc-loginTitle">{t('locked.title')}</h1>
          <p className="tc-loginSub">{t('locked.sub')}</p>
          <p className="tc-lockedText">{t('locked.body')}</p>
          <span className="tc-lockedPill">
            {t('locked.pill')} <b>@{username}</b>
          </span>
          <div className="tc-lockedActions">
            <button
              type="button"
              className="tc-authSubmit"
              onClick={onRecheck}
              disabled={checking || loggingOut}
            >
              {checking ? <span className="tc-spinner tc-spinnerSm" aria-hidden="true" /> : null}
              {t('locked.recheck')}
            </button>
            <button
              type="button"
              className="tc-btnGhost"
              onClick={onLogout}
              disabled={checking || loggingOut}
            >
              {t('action.logout')}
            </button>
          </div>
        </section>
        <p className="tc-loginFoot">{t('locked.foot')}</p>
      </main>
    </ViewShell>
  )
}
