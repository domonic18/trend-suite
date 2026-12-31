import type { CourseOpenTarget } from './features/course/courseStore.js'
import { requestOpenCourse } from './features/course/courseStore.js'
import { CoursePanel } from './features/course/CoursePanel.js'
import { setCoachPanelOpener, subscribeCoachJump } from './lib/jump.js'
import { en, NS, zh } from './locales.js'
import { BRAND_THEMES, createBrandThemeController } from './features/shell/theme.js'
import type { BrandThemeController } from './features/shell/theme.js'

const PANEL_ID = 'course'

export const inject = ['slots', 'locale', 'layout', 'theme']

interface CoachClientContext {
  effect: (fn: () => (() => void) | void) => void
  locale: {
    register: (ns: string, dicts: Record<string, Record<string, string>>) => () => void
    bind: (ns: string) => (key: string, params?: Record<string, unknown>) => string
  }
  slots: {
    inject: (key: string, callback: () => () => void) => void
    register: (options: Record<string, unknown>, component: unknown) => () => void
  }
  layout: { selectPanel: (panelId: string | null) => void }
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
 * 浏览器半：只注册一张课程学习主面板（`main` key=course，每次装配默认落地）与品牌主题
 * （明暗两份 `--dsw-alias-*` token 覆盖）。启动页、登录 / 注册、未开通提示、课程列表与
 * 课程页都在这一张面板内切换；不再往宿主对话面 / 右侧栏挂任何插槽。
 * React 从 DSH 的模块表取得；不导入任何 DSH Client 包。
 * 摘除宿主通用壳件不进插件包，走 profile 的 `--patch` 层（P13/P17）。
 */
export function apply(ctx: CoachClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }))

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

  // 对话栏里的引用芯片 / 相邻知识点 → 课程面板：面板已在屏上时这一次切换是空操作。
  setCoachPanelOpener(showCoursePanel)
  ctx.effect(() =>
    subscribeCoachJump((jump) => {
      const target: CourseOpenTarget =
        jump.kind === 'citation'
          ? {
              courseId: jump.citation.courseId,
              sectionId: jump.citation.sectionId,
              jump: {
                number: jump.citation.number,
                label: jump.citation.label,
                segmentId: jump.citation.segmentId,
              },
            }
          : {
              ...(jump.topic.courseId === undefined ? {} : { courseId: jump.topic.courseId }),
              sectionId: jump.topic.sectionId,
            }
      requestOpenCourse(target)
      showCoursePanel()
    }),
  )

  ctx.slots.inject('main', () => {
    const dispose = ctx.slots.register(
      {
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: () => ({ appearance }),
      },
      CoursePanel,
    )
    // 默认落地课程学习主面板：activePanelId 不持久化（P16），每次装配注册后一次性落地。
    showCoursePanel()
    return dispose
  })
}
