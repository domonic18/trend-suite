'use client'

import { useEffect, useRef, useState } from 'react'
import { ImageIcon } from 'lucide-react'
import { ApiError } from '@/features/lib/http'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { removeCourseCover, uploadCourseCover } from '../api'

const COVER_ACCEPT = 'image/png,image/jpeg,image/webp'
const COVER_MAX_BYTES = 5 * 1024 * 1024

/**
 * 课程封面弹窗（教师端需求 T1）：预览当前封面 / 选文件上传 / 移除。
 * 课程卡与制作台两处入口共用；已发布课程服务端 409 拒绝，文案透出。
 */
export function CoverDialog({
  courseId,
  title,
  coverUrl,
  onClose,
  onUpdated,
}: {
  courseId: string | null
  title?: string | undefined
  coverUrl: string | null
  onClose: () => void
  onUpdated: (coverUrl: string | null) => void
}) {
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (courseId) {
      setPreview(coverUrl)
      setError(null)
    }
  }, [courseId, coverUrl])

  async function upload(file: File) {
    if (!courseId || busy) return
    if (file.size > COVER_MAX_BYTES) {
      setError('封面图片不能超过 5MB')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const next = await uploadCourseCover(courseId, file)
      setPreview(next)
      onUpdated(next)
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'course_published'
          ? '课程已发布：请先由运营下线后再修改封面'
          : err instanceof ApiError
            ? err.message
            : '封面上传失败，请稍后再试',
      )
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!courseId || busy) return
    setBusy(true)
    setError(null)
    try {
      await removeCourseCover(courseId)
      setPreview(null)
      onUpdated(null)
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'course_published'
          ? '课程已发布：请先由运营下线后再移除封面'
          : err instanceof ApiError
            ? err.message
            : '封面移除失败，请稍后再试',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={courseId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title ? `课程封面 · ${title}` : '课程封面'}</DialogTitle>
        </DialogHeader>
        <div className="px-4 pt-3 pb-1">
          <div className="cover-preview">
            {preview ? (
              <img src={preview} alt="当前课程封面" />
            ) : (
              <span className="cover-preview-empty">
                <ImageIcon className="size-6" aria-hidden="true" />
                暂无封面
              </span>
            )}
          </div>
          <p className="mt-2 text-[12.5px] text-mut">
            支持 PNG / JPEG / WebP，不超过 5MB；学员端课程卡显示。
          </p>
          {error ? (
            <Alert variant="destructive" className="mt-3.5">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </div>
        <DialogFooter className="gap-2 border-t border-line px-4 py-3 sm:justify-end">
          {preview ? (
            <Button variant="outline" disabled={busy} onClick={() => void remove()}>
              移除封面
            </Button>
          ) : null}
          <Button variant="outline" onClick={onClose}>
            关闭
          </Button>
          <Button disabled={busy} onClick={() => fileInput.current?.click()}>
            {preview ? '更换封面' : '选择图片'}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept={COVER_ACCEPT}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) void upload(file)
              event.target.value = ''
            }}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
