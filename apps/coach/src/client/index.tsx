import React, { useState } from 'react'
import {
  COACH_CITATIONS_FENCE,
  COACH_NEAREST_FENCE,
  COACH_USAGE_FENCE,
} from '../shared/model.js'
import { CoachApp } from './App.js'
import { BrandBar, CoachHeroFrame, ComposerPlaceholder } from './BrandBar.js'
import type { CourseOpenTarget } from './courseStore.js'
import { requestOpenCourse } from './courseStore.js'
import { CoursePanel } from './CoursePanel.js'
import type { Translate } from './errors.js'
import {
  CitationsFenceLayer,
  NearestFenceLayer,
  UsageFenceLayer,
} from './fences.js'
import { TrendGlyph } from './icons.js'
import { setCoachPanelOpener, subscribeCoachJump } from './jump.js'
import { en, NS, zh } from './locales.js'
import { COACH_FENCE_CSS, COACH_SHELL_CSS } from './styles.js'
import { BRAND_THEMES, createBrandThemeController, type BrandThemeController } from './theme.js'

const TAB_ID = '@trend-suite/coach/trend-coach'
const TAB_KIND = 'trend-coach'
const PANEL_ID = 'course'

export const inject = [
  'slots',
  'locale',
  'sidebarRight',
  'sidebarRightTabs',
  'layout',
  'uiWorkspace',
  'theme',
]

function CoachLauncher({
  t,
  openCoach,
}: {
  t: Translate
  openCoach: () => void
}): React.ReactElement {
  const [hover, setHover] = useState(false)
  return (
    <button
      type="button"
      data-trend-coach-launcher=""
      title={t('launcher.label')}
      aria-label={t('launcher.label')}
      onClick={openCoach}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        blockSize: 28,
        padding: '0 8px',
        border: '1px solid transparent',
        borderRadius: 8,
        background: hover ? 'var(--dsw-alias-bg-layer-2)' : 'transparent',
        color: hover
          ? 'var(--dsw-alias-label-primary)'
          : 'var(--dsw-alias-label-secondary)',
        font: 'inherit',
        fontSize: 12,
        lineHeight: '28px',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      }}
    >
      <TrendGlyph size={16} />
      {t('launcher.short')}
    </button>
  )
}

interface CoachClientContext {
  effect: (fn: () => (() => void) | void) => void
  locale: {
    register: (ns: string, dicts: Record<string, Record<string, string>>) => () => void
    bind: (ns: string) => (key: string, params?: Record<string, unknown>) => string
  }
  sidebarRightTabs: {
    register: (definition: Record<string, unknown>) => () => void
  }
  slots: {
    inject: (key: string, callback: () => () => void) => void
    register: (options: Record<string, unknown>, component: unknown) => () => void
  }
  sidebarRight: { openTab: (kind: string) => void }
  layout: { selectPanel: (panelId: string | null) => void }
  uiWorkspace: {
    startSession: (
      workspaceId?: string,
      options?: { prompt?: string; whenDraftExists?: 'replace' | 'append' | 'keep' },
    ) => void
    openSession: (sessionId: string) => void
  }
  theme: {
    register: (definition: {
      id: string
      colorScheme: 'light' | 'dark'
      tokens: Record<string, string>
    }) => () => void
    setTheme: (id: string) => void
    getTheme: () => { preference: string; active: { id: string; colorScheme: string } }
  }
  on: (event: string, handler: (...args: never[]) => void) => () => boolean
}

/**
 * 浏览器半：课程学习主面板（main[key=course]，每次装配默认落地）、品牌主题
 * （明暗两份 `--dsw-alias-*` token 覆盖）、对话头部品牌栏、无会话品牌首页、
 * composer 占位、右侧栏「趋势伴学」页签、对话流引用/额度围栏层与 composer
 * 快捷入口。React 从 DSH 的模块表取得；不导入任何 DSH Client 包。
 * 摘除宿主通用壳件不进插件包，走 profile 的 `--patch` 层（P13/P17）。
 */
export function apply(ctx: CoachClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }))
  const t: Translate = ctx.locale.bind(NS)

  // 品牌主题：注册明暗两份覆盖层，把宿主的内置三态偏好映射到品牌主题（P15）。
  let appearance: BrandThemeController | null = null
  ctx.effect(() => {
    const disposeLight = ctx.theme.register(BRAND_THEMES.light)
    const disposeDark = ctx.theme.register(BRAND_THEMES.dark)
    const controller = createBrandThemeController({
      getTheme: () => ctx.theme.getTheme(),
      setTheme: (id) => ctx.theme.setTheme(id),
      subscribe: (handler) => ctx.on('theme/change', handler),
      matchMedia: (query) => (typeof window === 'undefined' ? null : window.matchMedia(query)),
    })
    appearance = controller
    return () => {
      controller.dispose()
      appearance = null
      disposeDark()
      disposeLight()
    }
  })

  const showCoursePanel = (): void => {
    try {
      ctx.layout.selectPanel(PANEL_ID)
    } catch {
      // 面板暂不可切换时保留打开请求，面板再次可见时会消费它。
    }
  }

  const openCourse = (target: CourseOpenTarget): void => {
    requestOpenCourse(target)
    showCoursePanel()
  }

  // 对话流围栏芯片 → 课程学习主面板：先切到主面板，再把跳转目标交给已挂载的面板。
  setCoachPanelOpener(showCoursePanel)
  ctx.effect(() =>
    subscribeCoachJump((jump) => {
      if (jump.kind === 'citation') {
        openCourse({
          courseId: jump.citation.courseId,
          sectionId: jump.citation.sectionId,
          jump: {
            number: jump.citation.number,
            label: jump.citation.label,
            segmentId: jump.citation.segmentId,
          },
        })
      } else {
        openCourse({
          ...(jump.topic.courseId === undefined ? {} : { courseId: jump.topic.courseId }),
          sectionId: jump.topic.sectionId,
        })
      }
    }),
  )

  ctx.effect(() => {
    if (typeof document === 'undefined') return undefined
    const style = document.createElement('style')
    style.setAttribute('data-trend-coach', 'shell')
    style.textContent = `${COACH_FENCE_CSS}\n${COACH_SHELL_CSS}`
    document.head.appendChild(style)
    return () => {
      style.remove()
    }
  })

  const fenceLayers = [
    [COACH_CITATIONS_FENCE, CitationsFenceLayer],
    [COACH_NEAREST_FENCE, NearestFenceLayer],
    [COACH_USAGE_FENCE, UsageFenceLayer],
  ] as const
  for (const [key, Layer] of fenceLayers) {
    ctx.slots.inject('conversation.chat.markdown.fence', () =>
      ctx.slots.register(
        {
          name: 'conversation.chat.markdown.fence',
          key,
          id: `@trend-suite/coach/fence/${key}`,
          locale: NS,
        },
        Layer,
      ),
    )
  }

  const askInConversation = (prompt: string): boolean => {
    try {
      ctx.uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'append' })
      return true
    } catch {
      return false
    }
  }

  ctx.effect(() =>
    ctx.sidebarRightTabs.register({
      id: TAB_ID,
      kind: TAB_KIND,
      multiple: false,
      keepMounted: false,
      title: () => t('app.title'),
      guide: [
        {
          id: 'trend-coach',
          order: 25,
          title: () => t('app.title'),
          description: () => t('app.tagline'),
          icon: TrendGlyph,
        },
      ],
    }),
  )

  ctx.slots.inject('main', () => {
    const dispose = ctx.slots.register(
      {
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: () => ({
          ask: askInConversation,
          openSession: (sessionId: string) => ctx.uiWorkspace.openSession(sessionId),
          appearance,
        }),
      },
      CoursePanel,
    )
    // 默认落地课程学习主面板：activePanelId 不持久化（P16），每次装配注册后一次性落地。
    showCoursePanel()
    return dispose
  })

  ctx.slots.inject('conversation.header.leading', () =>
    ctx.slots.register(
      {
        name: 'conversation.header.leading',
        locale: NS,
        inject: () => ({ backToCourse: showCoursePanel, appearance }),
      },
      BrandBar,
    ),
  )

  ctx.slots.inject('conversation.hero.frame', () =>
    ctx.slots.register(
      {
        name: 'conversation.hero.frame',
        id: 'trend-coach',
        locale: NS,
        inject: () => ({ backToCourse: showCoursePanel }),
      },
      CoachHeroFrame,
    ),
  )

  ctx.slots.inject('conversation.input.placeholder', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.placeholder',
        id: 'trend-coach',
        locale: NS,
        select: () => 'trend-coach',
      },
      ComposerPlaceholder,
    ),
  )

  ctx.slots.inject('sidebar.right.pane.tab', () =>
    ctx.slots.register(
      { name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS, inject: () => ({ openCourse }) },
      CoachApp,
    ),
  )

  ctx.slots.inject('conversation.input.right', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.right',
        id: 'trend-coach',
        order: 0,
        locale: NS,
        inject: () => ({ openCoach: () => ctx.sidebarRight.openTab(TAB_KIND) }),
      },
      CoachLauncher,
    ),
  )
}
