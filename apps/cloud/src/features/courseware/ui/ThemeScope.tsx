import type { ReactNode } from 'react'
import type { CourseThemeId } from '@trend-suite/contracts'
import { cn } from '@/lib/utils'

/**
 * 课程主题色作用域（arch/08 §6）：把 .theme-scope 与 theme-<id> 挂到容器上，
 * 作用域内 --c-* 表面 / 墨色与 --p-pri 三元组按课程主题解析，作用域外的
 * 工作台 chrome 不受影响。token 定义在 content.css，这里只负责挂类。
 */
export function ThemeScope({
  theme,
  className,
  children,
}: {
  theme: CourseThemeId
  className?: string
  children: ReactNode
}) {
  return <div className={cn('theme-scope', `theme-${theme}`, className)}>{children}</div>
}
