'use client'

import { useState } from 'react'
import { COURSE_THEMES, type CourseThemeId } from '@trend-suite/contracts'
import { cn } from '@/lib/utils'
import { ApiError } from '@/features/lib/http'
import { updateCourseTheme } from '../api'

/**
 * 课程主题色色板（仿 ai-presentaions 的主题切换）：圆色点一排，点选即切——
 * 乐观更新（本地先变、请求落后台），失败回滚并报错。主题存课程级，
 * 预览页与制作台两处入口共用本组件。
 */
export function ThemePicker({
  courseId,
  theme,
  onChange,
  className,
}: {
  courseId: string
  theme: CourseThemeId
  onChange: (theme: CourseThemeId) => void
  /** 挂载处的版式微调（如制作台工具行里贴底对齐）。 */
  className?: string
}) {
  /** 乐观值：点击先变，失败回滚——切色是即时视觉反馈，不等网络。 */
  const [pending, setPending] = useState<CourseThemeId | null>(null)
  const [error, setError] = useState<string | null>(null)
  const current = pending ?? theme

  function pick(next: CourseThemeId) {
    if (next === current) return
    setError(null)
    setPending(next)
    onChange(next)
    updateCourseTheme(courseId, next)
      .then(() => setPending(null))
      .catch((err: unknown) => {
        setPending(null)
        onChange(theme)
        setError(err instanceof ApiError ? err.message : '主题切换失败，请稍后再试')
      })
  }

  return (
    <div className={cn('flex items-center gap-1.5 py-0.5 pb-2', className)} role="group" aria-label="课程主题色">
      {COURSE_THEMES.map((item) => (
        <button
          key={item.id}
          type="button"
          className={cn(
            'size-4 shrink-0 cursor-pointer rounded-full border-2 border-transparent p-0 shadow-[inset_0_0_0_1.5px_rgba(255,255,255,0.55)] transition-transform duration-[120ms] hover:scale-112',
            item.id === current && 'border-ink shadow-[0_0_0_1.5px_var(--p-bg)]',
          )}
          style={{ background: item.swatch }}
          title={item.label}
          aria-label={`主题色：${item.label}`}
          aria-pressed={item.id === current}
          onClick={() => pick(item.id)}
        />
      ))}
      {error ? <span className="text-[11px] text-destructive">{error}</span> : null}
    </div>
  )
}
