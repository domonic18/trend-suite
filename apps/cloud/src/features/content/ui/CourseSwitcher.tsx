'use client'

import { routes } from '@/lib/routes'
import { useRouter } from 'next/navigation'
import type { CourseSummaryView } from '@trend-suite/contracts'
import { Check, ChevronDown, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { courseScaleOf, courseStatusTagOf, type StatusTag } from './coursePhase'
import { useCourses } from './CoursesProvider'

/**
 * 课程切换器（对齐原型 teacher-studio 的 sb-course，Notion / Linear 式）：
 * 按钮常显当前课程与状态，点开浮层列出全部课程（状态点 + 规模 + 当前项打勾），
 * 选中即跳转。定位 / Esc / 外点关闭由 Radix DropdownMenu 承接。
 * 触发钮与状态点的类名在这里定义，骨架（CourseSwitcherSkeleton）复用同一份。
 */

const TRIGGER_CLASS =
  'flex w-full cursor-pointer items-center gap-2 rounded-[9px] border border-line bg-bg px-[9px] py-[7px] text-left text-ink ' +
  'transition-[background-color,border-color,box-shadow] duration-[120ms] ' +
  'hover:border-[color-mix(in_srgb,var(--p-pri)_35%,var(--p-line))] hover:bg-soft ' +
  'aria-expanded:border-pri aria-expanded:ring-3 aria-expanded:ring-pri-soft'

/** 状态点：进行中（run）带脉冲，其余静态；颜色与课程卡状态标同一套语义。 */
const DOT_CLASS: Record<StatusTag['tone'], string> = {
  gray: 'bg-faint ring-3 ring-soft',
  run: 'bg-pri ring-3 ring-pri-soft animate-pulse-dot',
  warn: 'bg-warn ring-3 ring-warn-soft',
  ok: 'bg-success ring-3 ring-success-soft',
}

const ITEM_CLASS =
  'flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-[7px] text-left text-ink outline-none focus:bg-soft'

export function CourseSwitcher({ current }: { current: CourseSummaryView }) {
  const { courses } = useCourses()
  const router = useRouter()

  const tag = courseStatusTagOf(current)
  const progress =
    current.sectionCount > 0 ? ` · ${current.doneSectionCount}/${current.sectionCount} 节` : ''

  return (
    <div className="px-2.5 pt-1 pb-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={TRIGGER_CLASS} aria-label="切换课程">
            <span className={cn('size-[7px] shrink-0 rounded-full', DOT_CLASS[tag.tone])} />
            <span className="min-w-0 flex-1">
              <b className="block truncate text-[12.5px] leading-[1.35] font-semibold">{current.title}</b>
              <small className="block truncate text-[10.5px] leading-[1.45] text-mut">
                {tag.text}
                {progress}
              </small>
            </span>
            <ChevronDown
              className="size-[13px] shrink-0 text-faint transition-transform duration-150"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[264px] p-1.5" aria-label="切换课程">
          <div className="px-2 pt-[5px] pb-1.5 text-[10.5px] font-bold tracking-[0.08em] text-faint">
            切换课程
          </div>
          {courses.map((course) => {
            const on = course.id === current.id
            const itemTag = courseStatusTagOf(course)
            return (
              <DropdownMenuItem
                key={course.id}
                aria-checked={on}
                onSelect={() => router.push(routes.workbench.course(course.id))}
                className={cn(ITEM_CLASS, on && 'bg-pri-soft')}
              >
                <span className={cn('size-[7px] shrink-0 rounded-full', DOT_CLASS[itemTag.tone])} />
                <span className="min-w-0 flex-1">
                  <b className={cn('block truncate text-[12.5px] leading-[1.35] font-semibold', on && 'text-pri')}>
                    {course.title}
                  </b>
                  <small className="block truncate text-[10.5px] leading-[1.45] text-mut">
                    {courseScaleOf(course)}
                  </small>
                </span>
                <Check
                  className={cn('size-[13px] shrink-0 text-pri', on ? 'opacity-100' : 'opacity-0')}
                  aria-hidden="true"
                />
              </DropdownMenuItem>
            )
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => router.push(routes.workbench.create)}
            className="mt-[5px] flex w-full cursor-pointer items-center gap-1.5 border-t border-line px-2 pt-[5px] pb-[7px] text-[12.5px] text-mut outline-none focus:bg-soft focus:text-ink"
          >
            <Plus className="size-3.5" aria-hidden="true" /> 新建课程
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** 侧栏课程切换器的骨架占位（壳加载期）：与真实触发钮同形，刷新时不跳版。 */
export function CourseSwitcherSkeleton() {
  return (
    <div className="px-2.5 pt-1 pb-2" aria-hidden="true">
      <div className={cn(TRIGGER_CLASS, 'cursor-default hover:border-line hover:bg-bg')}>
        <span className="size-[7px] shrink-0 rounded-full bg-faint ring-3 ring-soft" />
        <span className="min-w-0 flex-1">
          <Skeleton className="h-3 w-[60%]" />
          <Skeleton className="mt-1 h-2.5 w-[40%]" />
        </span>
      </div>
    </div>
  )
}
