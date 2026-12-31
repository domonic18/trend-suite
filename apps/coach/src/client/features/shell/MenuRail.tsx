import React from 'react'
import type { Translate } from '../../lib/errors.js'
import { BookIcon, BrandMark } from '../../lib/icons.js'

/** 左列功能菜单栏：品牌标回课程列表 + 「课件」入口（后续功能在此追加）。 */
export function MenuRail({
  t,
  onHome,
}: {
  t: Translate
  onHome: () => void
}): React.ReactElement {
  return (
    <nav className="tc-menuRail" aria-label={t('menu.label')}>
      <button
        type="button"
        className="tc-menuBrand"
        title={t('app.title')}
        aria-label={t('app.title')}
        onClick={onHome}
      >
        <BrandMark size={30} />
      </button>
      <button type="button" className="tc-menuItem tc-menuItemOn" aria-current="page" onClick={onHome}>
        <BookIcon size={20} />
        <span>{t('menu.courseware')}</span>
      </button>
    </nav>
  )
}
