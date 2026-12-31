import React, { useRef } from 'react'
import { errorText } from '../../lib/errors.js'
import type { Translate } from '../../lib/errors.js'
import { ErrorPanel, Footer, useHostTheme } from '../../lib/ui.js'
import { COACH_CSS } from '../../styles.js'
import { LockedView } from '../auth/LockedView.js'
import { LoginView } from '../auth/LoginView.js'
import { WelcomeView } from '../auth/WelcomeView.js'
import type { BrandThemeController } from '../shell/theme.js'
import { CourseBody } from './CourseBody.js'
import { CourseHeader } from './CourseHeader.js'
import { useCoursePanel } from './useCoursePanel.js'
import { usePanelLayout } from './usePanelLayout.js'

export interface CoursePanelProps {
  t: Translate
  /** 外观三态（明亮 / 暗黑 / 跟随系统）；宿主主题服务缺席时为 null。 */
  appearance: BrandThemeController | null
}

/**
 * 学员端主面板，按登录态与权限分四页：
 * - 未登录：启动页 → 登录 / 注册页（用户名 + 口令，不用设备码）；
 * - 已登录未开通课程权限：未开通提示（不展示课程）；
 * - 已开通：我的课程列表（落地页）→ 课程页（功能菜单栏 / 课程目录侧栏 / 阅读区 / 伴学对话栏）。
 * 提问在对话栏原地完成（面板内 SSE 流式问答）；引用回跳经 courseStore 的 openRequest 驱动定位与播放。
 *
 * 这里只做页面切换与装配：状态机在 useCoursePanel，布局在 usePanelLayout，
 * 顶栏 / 主体 / 阅读区各自是只读视图模型的组件。
 */
export function CoursePanel({ t, appearance }: CoursePanelProps): React.ReactElement {
  const hostTheme = useHostTheme()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const readRef = useRef<HTMLDivElement | null>(null)
  const panel = usePanelLayout(rootRef, bodyRef)
  const model = useCoursePanel(t, panel, readRef)
  const { boot, guest, locked } = model
  return (
    <div className="tc-root tc-course" ref={rootRef} data-wb-theme={hostTheme}>
      <style>{COACH_CSS}</style>

      {guest.status === null ? (
        <div className="tc-courseBoot">
          {boot.failed ? (
            <ErrorPanel
              title={t('boot.error')}
              message={errorText(boot.error, t)}
              actionLabel={t('action.retry')}
              onAction={boot.onRetry}
            />
          ) : (
            <div className="tc-center" role="status">
              <span className="tc-spinner" aria-hidden="true" />
              <p>{t('boot.loading')}</p>
            </div>
          )}
        </div>
      ) : !model.signedIn ? (
        guest.phase === 'login' ? (
          <LoginView
            t={t}
            status={guest.status}
            appearance={appearance}
            notice={guest.notice}
            onSignedIn={guest.onSignedIn}
            onReload={guest.onReload}
          />
        ) : (
          <WelcomeView t={t} appearance={appearance} onStart={guest.onStart} />
        )
      ) : model.isLocked ? (
        <LockedView
          t={t}
          appearance={appearance}
          username={locked.username}
          checking={locked.checking}
          loggingOut={locked.loggingOut}
          onRecheck={locked.onRecheck}
          onLogout={locked.onLogout}
        />
      ) : (
        <>
          <CourseHeader t={t} appearance={appearance} model={model.header} />
          <CourseBody t={t} model={model.body} bodyRef={bodyRef} readRef={readRef} />
          <Footer t={t} />
        </>
      )}
    </div>
  )
}
