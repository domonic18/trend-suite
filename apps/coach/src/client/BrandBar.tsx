import React, { useEffect, useSyncExternalStore } from 'react'
import { accountInitial, accountLabel } from './account.js'
import { loadAccount, useCourseStore } from './courseStore.js'
import type { Translate } from './errors.js'
import { ArrowLeftIcon, BrandMark, MoonIcon } from './icons.js'
import type { AppearancePreference, BrandThemeController } from './theme.js'

export interface BrandBarProps {
  t: Translate
  /** 回到课程学习主面板（本次运行内保留当前节与阅读位置）。 */
  backToCourse: () => void
  appearance: BrandThemeController
}

export function appearanceLabel(
  t: Translate,
  preference: AppearancePreference,
): string {
  if (preference === 'dark') return t('appearance.dark')
  if (preference === 'system') return t('appearance.system')
  return t('appearance.light')
}

/** 外观三态按钮：明亮 → 暗黑 → 跟随系统循环；持久真相是内置偏好（P15）。 */
export function AppearanceButton({
  t,
  appearance,
  className = 'tc-appearance',
}: {
  t: Translate
  appearance: BrandThemeController
  className?: string
}): React.ReactElement {
  const durable = useSyncExternalStore(
    appearance.subscribe,
    appearance.getDurable,
    appearance.getDurable,
  )
  return (
    <button
      type="button"
      className={className}
      title={t('appearance.title')}
      aria-label={`${t('appearance.title')}：${appearanceLabel(t, durable)}`}
      onClick={() => appearance.cycleAppearance()}
    >
      <MoonIcon size={14} />
      <span className="tc-appearanceLabel">{t('appearance.label')}</span>
      <span className="tc-appearanceValue">{appearanceLabel(t, durable)}</span>
    </button>
  )
}

/** 对话面头部的品牌栏（slot `conversation.header.leading`）：品牌标 + 返回课程 + 学员头像 + 外观三态。 */
export function BrandBar({ t, backToCourse, appearance }: BrandBarProps): React.ReactElement {
  const { account, authEpoch } = useCourseStore()
  useEffect(() => {
    void loadAccount()
  }, [authEpoch])
  return (
    <div className="tc-brandBar" data-tc-brandbar="">
      <BrandMark size={24} />
      <b className="tc-brandBarName">{t('app.title')}</b>
      <button
        type="button"
        className="tc-brandBack"
        title={t('brandbar.backTitle')}
        onClick={backToCourse}
      >
        <ArrowLeftIcon size={14} />
        <span>{t('brandbar.back')}</span>
      </button>
      <span className="tc-brandBarSpace" />
      {account !== null ? (
        <span className="tc-brandAccount" role="img" aria-label={accountLabel(account)} title={accountLabel(account)}>
          {accountInitial(accountLabel(account))}
        </span>
      ) : null}
      <AppearanceButton t={t} appearance={appearance} />
    </div>
  )
}

/** 无会话首页的引导区（slot `conversation.hero.frame` 的 hoc 包装）。 */
export interface CoachHeroFrameProps {
  hero: boolean
  children?: React.ReactNode
  t: Translate
  backToCourse: () => void
}

export function CoachHeroFrame({ hero, children, t, backToCourse }: CoachHeroFrameProps): React.ReactElement {
  return (
    <div style={{ display: 'contents' }}>
      {hero ? (
        <div className="tc-heroIntro" data-tc-hero="">
          <BrandMark size={56} />
          <h1 className="tc-heroTitle">{t('hero.title')}</h1>
          <p className="tc-heroLead">{t('hero.lead')}</p>
          <div className="tc-heroActions">
            <button type="button" className="tc-heroBtn tc-heroBtnPrimary" onClick={backToCourse}>
              {t('hero.continue')}
            </button>
            <button type="button" className="tc-heroBtn" onClick={backToCourse}>
              {t('hero.courses')}
            </button>
          </div>
        </div>
      ) : null}
      {children}
    </div>
  )
}

/** composer 输入框占位（slot `conversation.input.placeholder` chain 层）。 */
export function ComposerPlaceholder({ t }: { t: Translate }): React.ReactElement {
  return <span className="tc-composerPlaceholder">{t('composer.placeholder')}</span>
}
