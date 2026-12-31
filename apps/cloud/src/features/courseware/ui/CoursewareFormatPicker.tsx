'use client'

import { useState } from 'react'
import type { CoursewareFormat } from '@trend-suite/contracts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ApiError } from '@/features/lib/http'
import { updateCoursewareFormat } from '../api'

/**
 * 课件格式切换（教师端需求 T22）：一门课选一次——文章版（DSL 正文 + 课件）或
 * 页版（一叠页）。格式决定生产车道与学员端的呈现；已发布课程服务端会拒绝（409），
 * 文案原样带出。与主题色板同排，放在制作工作区页头。
 */
export function CoursewareFormatPicker({
  courseId,
  format,
  onChanged,
}: {
  courseId: string
  format: CoursewareFormat
  onChanged: (next: CoursewareFormat) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const change = async (value: string) => {
    if (value !== 'dsl' && value !== 'deck') return
    const next: CoursewareFormat = value
    if (next === format || busy) return
    setBusy(true)
    setError(null)
    try {
      onChanged(await updateCoursewareFormat(courseId, next))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '切换课件格式失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="format-picker" title={error ?? '课件格式：文章版（长文 + 课件）/ 页版（一叠页，PPT 式）'}>
      <Select value={format} onValueChange={(value) => void change(value)} disabled={busy}>
        <SelectTrigger className="format-picker-trigger" aria-label="课件格式">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="dsl">文章版</SelectItem>
          <SelectItem value="deck">页版</SelectItem>
        </SelectContent>
      </Select>
      {error ? <span className="format-picker-error">{error}</span> : null}
    </span>
  )
}
