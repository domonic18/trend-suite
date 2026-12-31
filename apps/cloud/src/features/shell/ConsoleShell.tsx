'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { Menu } from 'lucide-react'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { useSession } from '@/features/accounts/SessionProvider'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { BuildInfo } from './BuildInfo'
import { ThemeIconButton, UserMenu, useWorkbenchTheme } from './ThemeToggle'

/**
 * 控制台统一壳（评审 #5）：工作台与运营台此前各写一套侧栏/顶栏/用户区
 * （三个用户菜单实现）。这里只画结构，两个壳退化为配置——
 * 侧栏 = 品牌 + nav 槽 + 侧栏附加槽 + 版本行；顶栏 = 面包屑槽 + 主题钮 + 用户菜单。
 * 主题跟随工作台（console 全区同一 data-wb-theme，门户/登录保持浅色）。
 *
 * 壳的度量类（网格 / 侧栏 / 顶栏 / 主区）从这里导出，ConsoleSkeleton 复用同一份，
 * 骨架与真壳同构；手机档（<768px，与 lib/breakpoints.ts PHONE_QUERY 互指）
 * 侧栏收成抽屉。
 */

/** 两栏网格：左 224px 侧栏 + 右主列；手机档单列。 */
export const SHELL_GRID_CLASS =
  'grid min-h-screen grid-cols-[224px_minmax(0,1fr)] max-md:grid-cols-[minmax(0,1fr)]'

/** 桌面侧栏：吸顶满高、自身滚动；手机档由 Sheet 抽屉承接。 */
export const SHELL_SIDEBAR_CLASS =
  'sticky top-0 flex h-screen flex-col overflow-y-auto border-r border-line bg-bg max-md:hidden'

/** 顶栏：高度取 --shell-header-h token（chat-center 全高布局与它对齐）。 */
export const SHELL_HEADER_CLASS =
  'sticky top-0 z-30 flex h-[var(--shell-header-h)] items-center gap-2 border-b border-line bg-bg/90 px-4 text-[13px] text-mut max-md:gap-1 max-md:px-2.5'

/** 主区：列表页限宽 1200px；手机档收窄内边距。 */
export const SHELL_MAIN_CLASS = 'w-full max-w-[1200px] px-6 pt-5 pb-10'
export const SHELL_MAIN_PHONE_CLASS = 'max-md:px-3.5 max-md:pt-3.5 max-md:pb-8'

/**
 * 对话工作台形态（课程页）的主区：通栏贴顶全高，自身滚动。
 * ResizablePanelGroup 带 inline height:100%，父级必须有确定高度——否则面板塌成
 * 内容高，对话区下方大片空白。单列堆叠（窄屏）高于视口时在此容器内滚动，
 * 防止内容溢出带动整页滚动、把左侧栏截断在半屏。
 */
const SHELL_MAIN_CHAT_CENTER_CLASS =
  'h-[calc(100vh-var(--shell-header-h))] max-w-none overflow-y-auto p-0 ' +
  'supports-[height:100dvh]:h-[calc(100dvh-var(--shell-header-h))]'

/** 侧栏导航项与跨区入口共用的行样式。 */
export const NAV_ITEM_CLASS = 'my-0.5 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13.5px] text-mut'
const NAV_ICON_CLASS = 'size-4 shrink-0 opacity-85'

/** 面包屑分隔线：斜细线。 */
export const CRUMB_SEP_CLASS =
  'mr-2.5 ml-1.5 h-[0.9em] w-px shrink-0 skew-x-[-16deg] bg-faint max-md:mr-1.5 max-md:ml-1'

export type ShellNavItem = {
  key: string
  label: string
  href: string
  icon?: ReactNode
  active?: boolean
}

/** 侧栏品牌块：图标 + 名称 + 区域副标。 */
export function ShellBrand({ areaLabel }: { areaLabel: string }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-line p-4">
      <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-linear-to-br from-pri to-pri-deep font-bold text-white">
        趋
      </span>
      <span>
        <b className="block text-[14px]">趋势课程</b>
        <small className="text-[11px] text-mut">{areaLabel}</small>
      </span>
    </div>
  )
}

/** 侧栏导航组：组名 + 若干导航项；icon 可选。 */
export function ShellNav({ items, group }: { items: ShellNavItem[]; group?: string }) {
  return (
    <>
      {group ? (
        <div className="px-2.5 pt-3 pb-[5px] text-[11px] font-bold tracking-[0.08em] text-faint">{group}</div>
      ) : null}
      {items.map((item) => (
        <Link
          key={item.key}
          className={cn(NAV_ITEM_CLASS, item.active && 'bg-pri-soft font-semibold text-pri')}
          href={item.href}
          aria-current={item.active ? 'page' : undefined}
        >
          {item.icon ? (
            <svg className={NAV_ICON_CLASS} viewBox="0 0 24 24" aria-hidden="true">
              {item.icon}
            </svg>
          ) : null}
          {item.label}
        </Link>
      ))}
    </>
  )
}

/** 侧栏底部的跨区入口（运营台 ↔ 生产工作台）。 */
export function ShellEntry({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  return (
    <Link className={cn(NAV_ITEM_CLASS, 'hover:bg-pri-soft hover:text-pri')} href={href}>
      <svg className={NAV_ICON_CLASS} viewBox="0 0 24 24" aria-hidden="true">
        {icon}
      </svg>
      {children}
    </Link>
  )
}

export function Crumb({ items }: { items: Array<{ label: string; href?: string; title?: string }> }) {
  return (
    <nav className="flex min-w-0 items-center text-[13px]" aria-label="面包屑">
      {items.map((item, index) => (
        <Fragment key={`${item.label}-${index}`}>
          {index > 0 ? <i className={CRUMB_SEP_CLASS} aria-hidden="true" /> : null}
          {item.href ? (
            <Link
              className="min-w-0 shrink truncate py-1 text-mut underline decoration-line underline-offset-[3px] hover:text-pri"
              title={item.title}
              href={item.href}
            >
              {item.label}
            </Link>
          ) : (
            <span className="min-w-0 shrink truncate font-medium text-ink" aria-current="page">
              {item.label}
            </span>
          )}
        </Fragment>
      ))}
    </nav>
  )
}

export function ConsoleShell({
  areaLabel,
  nav,
  navExtra,
  sidebarExtra,
  crumb,
  topExtra,
  chatCenter = false,
  children,
}: {
  /** 品牌副标（生产工作台 / 运营控制台）。 */
  areaLabel: string
  nav: ReactNode
  /** 导航之后的附加块（课程切换器）。 */
  navExtra?: ReactNode
  /** 侧栏底部 footer 槽（运营台入口等，与版本行共置底部块）。 */
  sidebarExtra?: ReactNode
  crumb: ReactNode
  /** 顶栏右侧在主题切换前的紧凑操作槽（如课程工作台直达运行诊断）。 */
  topExtra?: ReactNode
  /** 对话工作台形态：主区通栏全高（WorkbenchSplit 贴顶到底）。 */
  chatCenter?: boolean
  children: ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const session = useSession()
  const { theme, toggle } = useWorkbenchTheme()
  const user = session.user
  // 手机档侧栏收成抽屉；路由变化自动收起
  const [navOpen, setNavOpen] = useState(false)
  useEffect(() => setNavOpen(false), [pathname])

  const sidebarContent = (
    <>
      <ShellBrand areaLabel={areaLabel} />
      <nav className="flex-1 px-3 py-2.5">
        {nav}
        {navExtra}
      </nav>
      <footer className="mt-auto flex flex-col gap-2 border-t border-line p-3">
        {sidebarExtra}
        <BuildInfo />
      </footer>
    </>
  )

  return (
    <div className={cn(SHELL_GRID_CLASS, chatCenter && 'chat-center')}>
      <aside className={SHELL_SIDEBAR_CLASS}>{sidebarContent}</aside>
      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent side="left" className="w-[min(224px,calc(100vw-3rem))]">
          <SheetTitle className="sr-only">导航</SheetTitle>
          {sidebarContent}
        </SheetContent>
      </Sheet>
      <div className="min-w-0">
        <header className={SHELL_HEADER_CLASS}>
          <Button
            variant="ghost"
            size="icon"
            className="hidden size-10 shrink-0 -ml-2 max-md:inline-flex"
            aria-label="打开导航"
            aria-expanded={navOpen}
            onClick={() => setNavOpen(true)}
          >
            <Menu className="size-5" aria-hidden="true" />
          </Button>
          {crumb}
          <div className="ml-auto flex items-center gap-1.5 max-md:gap-1">
            {topExtra}
            <ThemeIconButton theme={theme} onToggle={toggle} />
            <UserMenu
              name={user?.displayName ?? user?.username ?? ''}
              role={user?.role ?? ''}
              onLogout={() => {
                void session.logout().then(() => router.replace(routes.login))
              }}
            />
          </div>
        </header>
        <main
          className={cn(
            SHELL_MAIN_CLASS,
            chatCenter ? SHELL_MAIN_CHAT_CENTER_CLASS : SHELL_MAIN_PHONE_CLASS,
          )}
        >
          {children}
        </main>
      </div>
    </div>
  )
}
