import React, { useState } from 'react'
import {
  COACH_CITATIONS_FENCE,
  COACH_NEAREST_FENCE,
  COACH_USAGE_FENCE,
} from '../shared/model.js'
import { CoachApp } from './App.js'
import type { CourseOpenTarget } from './courseStore.js'
import { requestOpenCourse } from './courseStore.js'
import { CoursePanel } from './CoursePanel.js'
import type { Translate } from './errors.js'
import {
  CitationsFenceLayer,
  NearestFenceLayer,
  UsageFenceLayer,
} from './fences.js'
import { BookIcon, TrendGlyph } from './icons.js'
import { setCoachPanelOpener, subscribeCoachJump } from './jump.js'
import { en, NS, zh } from './locales.js'
import { COACH_FENCE_CSS } from './styles.js'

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

function CoursePanelIcon({ size }: { size: number }): React.ReactElement {
  return <BookIcon size={size} />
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
  }
}

/**
 * 浏览器半：课程学习主面板（main[key=course] + 侧栏「课程学习」入口）、
 * 右侧栏的「趋势伴学」页签（用量/最近引用）、对话流里的引用/额度围栏层
 * 与 composer 快捷入口。React 从 DSH 的模块表取得；不导入任何 DSH Client 包。
 */
export function apply(ctx: CoachClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }))
  const t: Translate = ctx.locale.bind(NS)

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
    style.setAttribute('data-trend-coach', 'fences')
    style.textContent = COACH_FENCE_CSS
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

  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: () => ({ ask: askInConversation }),
      },
      CoursePanel,
    ),
  )

  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 10,
        label: () => t('panel.label'),
        locale: NS,
      },
      CoursePanelIcon,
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
