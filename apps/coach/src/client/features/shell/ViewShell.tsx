import React from 'react'
import { AppearanceButton } from './AppearanceButton.js'
import type { Translate } from '../../lib/errors.js'
import type { BrandThemeController } from './theme.js'

/**
 * 孤岛页外壳（启动页 / 登录注册 / 未开通提示）：整页内容 + 右上角只有外观钮，
 * 不带课程页头部的账号芯片与面包屑。
 */
export function ViewShell({
  t,
  appearance,
  children,
}: {
  t: Translate
  appearance: BrandThemeController | null
  children: React.ReactNode
}): React.ReactElement {
  return (
    <div className="tc-viewShell">
      <header className="tc-viewBar">
        <div className="tc-viewCorner">
          {appearance !== null ? (
            <AppearanceButton t={t} appearance={appearance} className="tc-appearance" />
          ) : null}
        </div>
      </header>
      <div className="tc-viewMain">{children}</div>
    </div>
  )
}
