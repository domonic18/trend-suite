import React from 'react'
import type { Translate } from '../../lib/errors.js'
import {
  BrandMark,
  LogoutIcon,
  PanelLeftIcon,
  PanelRightIcon,
  RefreshIcon,
} from '../../lib/icons.js'
import { AccountMenu } from '../shell/AccountMenu.js'
import { AppearanceButton } from '../shell/AppearanceButton.js'
import type { BrandThemeController } from '../shell/theme.js'
import { COURSE_TOC_ID } from './CourseToc.js'
import type { CourseHeaderModel } from './panelModel.js'

/** 对话栏根节点 id：顶栏开合钮与列缝的 aria-controls 都指它。 */
export const CHAT_PANEL_ID = 'tc-course-chat'

/**
 * 课程页顶栏：品牌标、面包屑（可点）、进度 chip 与动作区（刷新 / 外观 / 目录开合 / 伴学开合 / 账号）。
 * 只读模型、只回调动作；登录后的列表页与课程页共用。
 */
export function CourseHeader({
  t,
  appearance,
  model,
}: {
  t: Translate
  appearance: BrandThemeController | null
  model: CourseHeaderModel
}): React.ReactElement {
  const { inCourse, courseTitle, sectionTitle, stats, loading, loggingOut, account, toc, chat } = model
  return (
    <header className="tc-courseBar">
      <div className="tc-courseBarBrand">
        <BrandMark size={26} />
        {inCourse ? null : <span className="tc-courseBarTitle">{t('app.title')}</span>}
      </div>
      {inCourse ? (
        <nav className="tc-courseCrumbs" aria-label={t('layout.crumbs')}>
          <button type="button" className="tc-crumbLink" onClick={model.onBackToList}>
            {t('course.listTitle')}
          </button>
          <span className="tc-crumbSep" aria-hidden="true">
            /
          </span>
          <button
            type="button"
            className="tc-crumbLink tc-crumbCourse"
            title={t('course.backToToc')}
            onClick={model.onCourseCrumb}
          >
            {courseTitle}
          </button>
          {sectionTitle !== '' ? (
            <>
              <span className="tc-crumbSep" aria-hidden="true">
                /
              </span>
              <b>{sectionTitle}</b>
            </>
          ) : null}
        </nav>
      ) : (
        <nav className="tc-courseCrumbs" aria-label={t('layout.crumbs')}>
          <b>{t('course.listTitle')}</b>
        </nav>
      )}
      <div className="tc-courseChips">
        {inCourse && stats.total > 0 ? (
          <>
            <span className="tc-chip tc-chipMono">
              {t('course.headProgress', { completed: stats.done, total: stats.total })}
            </span>
            <span className="tc-chip">{t('course.headPct', { progress: stats.pct })}</span>
          </>
        ) : null}
      </div>
      <div className="tc-headActions">
        <button
          type="button"
          className="tc-iconBtn"
          title={t('action.refresh')}
          aria-label={t('action.refresh')}
          disabled={loading}
          onClick={model.onRefresh}
        >
          <span className={loading ? 'tc-spin' : undefined}>
            <RefreshIcon size={16} />
          </span>
        </button>
        {appearance !== null ? <AppearanceButton t={t} appearance={appearance} /> : null}
        {toc.available ? (
          <button
            type="button"
            className={`tc-btn tc-btnQuiet tc-btnSmall tc-tocToggle${toc.shown ? ' tc-tocToggleOn' : ''}`}
            aria-expanded={toc.shown}
            aria-controls={COURSE_TOC_ID}
            title={toc.shown ? t('layout.collapseToc') : t('layout.expandToc')}
            onClick={model.onToggleToc}
          >
            <PanelLeftIcon size={15} />
            <span className="tc-tocToggleLabel">{t('course.toc')}</span>
          </button>
        ) : null}
        {chat.available ? (
          <button
            type="button"
            className={`tc-btn tc-btnQuiet tc-btnSmall tc-chatToggle${chat.shown ? ' tc-chatToggleOn' : ''}`}
            aria-expanded={chat.shown}
            aria-controls={CHAT_PANEL_ID}
            title={chat.title}
            onClick={model.onToggleChat}
          >
            <PanelRightIcon size={15} />
            <span className="tc-chatToggleLabel">{t('chat.toggle')}</span>
          </button>
        ) : null}
        {account !== null ? (
          <AccountMenu t={t} user={account} loggingOut={loggingOut} onLogout={model.onLogout} />
        ) : (
          <button
            type="button"
            className="tc-iconBtn"
            title={t('action.logout')}
            aria-label={t('action.logout')}
            disabled={loggingOut}
            onClick={model.onLogout}
          >
            <LogoutIcon size={16} />
          </button>
        )}
      </div>
    </header>
  )
}
