'use client'

import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import { CourseSwitcherSkeleton } from '@/features/content/ui/CourseSwitcher'
import {
  CRUMB_SEP_CLASS,
  NAV_ITEM_CLASS,
  SHELL_GRID_CLASS,
  SHELL_HEADER_CLASS,
  SHELL_MAIN_CLASS,
  SHELL_MAIN_PHONE_CLASS,
  SHELL_SIDEBAR_CLASS,
  ShellBrand,
} from './ConsoleShell'

/**
 * 载入骨架：会话校验期间占位。
 *
 * 以前是整页换成一行「正在校验登录状态…」，切页时闪一下；
 * 现在换成「壳还在、内容区是骨架」——布局不动，只有内容在长出来。
 *
 * 壳骨架（ShellSkeleton）直接复用 ConsoleShell 的度量类：侧栏 / 顶栏 / 主区
 * 的尺寸与真壳同构，刷新时从骨架到真实壳视觉连续，不产生「换了个中间页」的感觉。
 */

function ShellSkeleton({
  areaLabel,
  sidebar,
  crumb,
  corner,
  children,
}: {
  areaLabel: string
  sidebar: React.ReactNode
  crumb: React.ReactNode
  corner: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className={SHELL_GRID_CLASS}>
      <aside className={SHELL_SIDEBAR_CLASS}>
        <ShellBrand areaLabel={areaLabel} />
        {sidebar}
      </aside>
      <div className="min-w-0">
        <header className={SHELL_HEADER_CLASS}>
          {crumb}
          <div className="ml-auto flex items-center gap-1.5">{corner}</div>
        </header>
        <main className={cn(SHELL_MAIN_CLASS, SHELL_MAIN_PHONE_CLASS)} aria-busy="true" aria-live="polite">
          <div className="flex min-h-[calc(100vh-200px)] flex-col gap-2.5">{children}</div>
        </main>
      </div>
    </div>
  )
}

/** 主区骨架条目：标题 / 副标题 / 若干卡片行。 */
function PageRows({ rows }: { rows: number }) {
  return (
    <>
      <Skeleton className="h-[22px] w-[32%]" />
      {rows > 1 ? <Skeleton className="h-[14px] w-[56%]" /> : null}
      {Array.from({ length: Math.max(rows, 1) }, (_, index) => (
        <Skeleton className="h-[78px]" key={index} />
      ))}
    </>
  )
}

/** 工作台骨架：侧栏导航 / 课程切换器 / 顶栏面包屑与控件都有占位。 */
export function WorkbenchSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <ShellSkeleton
      areaLabel="生产工作台"
      sidebar={
        <nav className="flex-1 px-3 py-2.5" aria-hidden="true">
          <div className="px-2.5 pt-3 pb-[5px] text-[11px] font-bold tracking-[0.08em] text-faint">工作台</div>
          {[0, 1].map((index) => (
            <div className={NAV_ITEM_CLASS} key={index}>
              <Skeleton className="size-4 shrink-0 rounded-[4px]" />
              <Skeleton className="h-3 w-14 rounded-[4px]" />
            </div>
          ))}
          <CourseSwitcherSkeleton />
        </nav>
      }
      crumb={
        <nav className="flex min-w-0 items-center" aria-hidden="true">
          <Skeleton className="h-3 w-16 rounded-[4px]" />
          <i className={CRUMB_SEP_CLASS} />
          <Skeleton className="h-3 w-[120px] rounded-[4px]" />
        </nav>
      }
      corner={
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <Skeleton className="size-[26px] rounded-full" />
          <Skeleton className="size-[30px] rounded-full" />
        </div>
      }
    >
      <PageRows rows={Math.max(rows, 4)} />
    </ShellSkeleton>
  )
}

/** 运营控制台的载入骨架（没有用户信息时也能画）。 */
export function OpsSkeleton() {
  return (
    <ShellSkeleton areaLabel="运营控制台" sidebar={null} crumb={<span>运营控制台</span>} corner={null}>
      <PageRows rows={4} />
    </ShellSkeleton>
  )
}

/**
 * 主区内容骨架（无壳）：路由级 loading.tsx 用。
 * 流式加载期间 layout 的壳（侧栏/顶栏）已经流出——loading 只画主区，
 * 再画完整壳会叠加出双壳中间页。
 */
export function ContentSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <main className={cn(SHELL_MAIN_CLASS, SHELL_MAIN_PHONE_CLASS)} aria-busy="true">
      <div className="flex flex-col gap-2.5">
        <PageRows rows={rows} />
      </div>
    </main>
  )
}
