import React from 'react'
import type { Translate } from '../../lib/errors.js'
import { ArrowRightIcon, BrandMark } from '../../lib/icons.js'
import type { BrandThemeController } from '../shell/theme.js'
import { ViewShell } from '../shell/ViewShell.js'

const POINTS = [1, 2, 3, 4] as const

/**
 * 启动页（安装后 / 未登录时的第一个页面）：介绍趋势交易理论，
 * 只有一个动作「开始学习」→ 登录 / 注册页。
 */
export function WelcomeView({
  t,
  appearance,
  onStart,
}: {
  t: Translate
  appearance: BrandThemeController | null
  onStart: () => void
}): React.ReactElement {
  return (
    <ViewShell appearance={appearance} t={t}>
      <main className="tc-welcome">
        <div className="tc-welcomeInner">
          <section className="tc-welcomeHero">
            <div className="tc-welcomeCopy">
              <BrandMark size={40} />
              <p className="tc-welcomeEyebrow">{t('welcome.eyebrow')}</p>
              <h1 className="tc-welcomeTitle">{t('welcome.title')}</h1>
              <p className="tc-welcomeLead">{t('welcome.lead')}</p>
              <div className="tc-welcomeCta">
                <button type="button" className="tc-welcomeGo" onClick={onStart}>
                  {t('welcome.cta')}
                  <ArrowRightIcon size={15} />
                </button>
                <span className="tc-welcomeHint">{t('welcome.hint')}</span>
              </div>
            </div>
            <figure className="tc-welcomeFigure">
              {/* 趋势示意：实线 = 价格（推动与回调交替，高点低点依次抬高），虚线 = 趋势线；纯图元无外部资源 */}
              <svg viewBox="0 0 460 280" role="img" aria-label={t('welcome.figureAlt')}>
                <g className="tc-wfGrid" strokeWidth={1}>
                  <path d="M16 60H444M16 120H444M16 180H444M16 240H444" />
                </g>
                <polygon
                  className="tc-wfArea"
                  points="16,236 64,196 84,214 128,156 150,180 200,122 222,150 272,92 296,118 348,66 372,90 432,30 432,262 16,262"
                />
                {/* 虚线 = 趋势线：依次穿过各回调低点（价格始终在它上方） */}
                <line
                  className="tc-wfTrend"
                  x1={16}
                  y1={243}
                  x2={444}
                  y2={59}
                  strokeWidth={1.3}
                  strokeDasharray="5 5"
                />
                <polyline
                  className="tc-wfPrice"
                  points="16,236 64,196 84,214 128,156 150,180 200,122 222,150 272,92 296,118 348,66 372,90 432,30"
                />
                <g className="tc-wfPullback" strokeWidth={1.6}>
                  <circle cx={84} cy={214} r={3.6} />
                  <circle cx={150} cy={180} r={3.6} />
                  <circle cx={222} cy={150} r={3.6} />
                  <circle cx={296} cy={118} r={3.6} />
                  <circle cx={372} cy={90} r={3.6} />
                </g>
                <g className="tc-wfImpulse">
                  <circle cx={64} cy={196} r={2.4} />
                  <circle cx={128} cy={156} r={2.4} />
                  <circle cx={200} cy={122} r={2.4} />
                  <circle cx={272} cy={92} r={2.4} />
                  <circle cx={348} cy={66} r={2.4} />
                  <circle cx={432} cy={30} r={2.4} />
                </g>
                <text className="tc-wfLabel" x={20} y={150}>
                  {t('welcome.figureImpulse')}
                </text>
                <text className="tc-wfLabel" x={100} y={232}>
                  {t('welcome.figurePullback')}
                </text>
              </svg>
              <figcaption>{t('welcome.figureCaption')}</figcaption>
            </figure>
          </section>

          <section className="tc-welcomePoints" aria-label={t('welcome.pointsLabel')}>
            {POINTS.map((point) => (
              <article className="tc-wpoint" key={point}>
                <span className="tc-wpointNo">{`0${point}`}</span>
                <h3>{t(`welcome.p${point}Title`)}</h3>
                <p>{t(`welcome.p${point}Body`)}</p>
              </article>
            ))}
          </section>

          <p className="tc-welcomeNote">{t('welcome.note')}</p>
        </div>
      </main>
    </ViewShell>
  )
}
