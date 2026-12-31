'use client'

import { routes } from '@/lib/routes'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import type { CSSProperties } from 'react'
import type { CourseSummaryView } from '@trend-suite/contracts'
import { BookOpen, ImageIcon, Pencil, X } from 'lucide-react'
import { ApiError } from '@/features/lib/http'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { CoverDialog } from '@/features/courseware/ui/CoverDialog'
import { EmptyState, ErrorState, Notice } from '@/components/kit/feedback'
import { Field } from '@/components/kit/field'
import { FormDialog } from '@/components/kit/form-dialog'
import { PageHeader } from '@/components/kit/page-header'
import { StatusBadge } from '@/components/kit/status-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { deleteCourse, renameCourse } from '../api'
import { useCourses } from './CoursesProvider'
import { NewCoursePanel } from './NewCoursePanel'
import { COURSE_STATUS_TONE, courseScaleOf, courseStatusTagOf, progressOf } from './coursePhase'
import { useReadinessBadges } from './useReadinessBadges'

function formatTime(iso: string): string {
  const date = new Date(iso)
  const md = `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  return date.getFullYear() === new Date().getFullYear() ? md : `${date.getFullYear()}-${md}`
}

/** 封面色相（借鉴 SasanImmersive 课程卡）：课程 id 哈希出稳定 hue，无封面图也有视觉锚点。 */
function coverHueOf(id: string): number {
  let hash = 0
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) % 360
  return hash
}

/** 封面底：hue 渐变 + 首字 monogram；深浅主题各一套浓度（Tailwind 任意值，色相仍是运行时变量）。 */
const COVER_CLASS =
  'relative -mx-4 -mt-4 mb-3 grid aspect-[2.6] place-items-center overflow-hidden border-b border-line ' +
  'bg-[linear-gradient(115deg,hsl(var(--cover-hue)_45%_91%),hsl(var(--cover-hue)_52%_82%))] ' +
  'dark:bg-[linear-gradient(115deg,hsl(var(--cover-hue)_23%_17%),hsl(var(--cover-hue)_30%_31%))]'
const MONO_CLASS =
  'text-[clamp(26px,3vw,40px)] leading-none font-semibold ' +
  'text-[hsl(var(--cover-hue)_42%_38%)] dark:text-[hsl(var(--cover-hue)_30%_85%)]'
/** 卡片右上角操作条：悬停 / 聚焦 / 触屏 / 窄屏常显（操作面不依赖悬停）。 */
const CARD_ACTS_CLASS =
  'absolute top-2.5 right-2.5 z-[2] inline-flex gap-0.5 rounded-[var(--r-ctrl)] bg-bg/88 px-1 py-0.5 ' +
  'pointer-events-none opacity-0 transition-opacity duration-150 ' +
  'group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 ' +
  'max-md:pointer-events-auto max-md:opacity-100 ' +
  '[@media(hover:none)_and_(pointer:coarse)]:pointer-events-auto [@media(hover:none)_and_(pointer:coarse)]:opacity-100'
const CARD_GRID_CLASS = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-3.5'

export function CourseList() {
  const { courses, loading, error, refresh } = useCourses()
  const badges = useReadinessBadges(courses)
  const [renaming, setRenaming] = useState<CourseSummaryView | null>(null)
  const [deleting, setDeleting] = useState<CourseSummaryView | null>(null)
  const [coverEditing, setCoverEditing] = useState<CourseSummaryView | null>(null)
  const [coverEdited, setCoverEdited] = useState(false)
  const closeCover = () => {
    const changed = coverEdited
    setCoverEditing(null)
    setCoverEdited(false)
    if (changed) refresh()
  }
  // 新建课程是页面内嵌面板（Sasan 式）：#create 锚点驱动，无弹窗无路由跳转。
  const [creating, setCreating] = useState(false)
  useEffect(() => {
    const sync = () => setCreating(window.location.hash === `#${routes.workbench.create.split('#')[1]}`)
    sync()
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  const closeCreate = () => {
    window.location.hash = ''
  }

  if (creating) {
    return (
      <NewCoursePanel
        onCancel={closeCreate}
        onCreated={() => {
          closeCreate()
          refresh()
        }}
      />
    )
  }

  return (
    <section>
      <PageHeader
        title="我的课程"
        className="mt-0 mb-[18px]"
        actions={
          <Button asChild>
            <a href={routes.workbench.create}>新建课程</a>
          </Button>
        }
      />

      {error && courses.length === 0 ? (
        <ErrorState title="课程列表加载失败" message={error} onRetry={refresh} />
      ) : error ? (
        <Notice tone="error">{error}</Notice>
      ) : null}

      {loading ? (
        <div className={CARD_GRID_CLASS} aria-busy="true">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-[232px] rounded-xl" />
          ))}
        </div>
      ) : courses.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="还没有课程"
          description="点右上角「新建课程」创建第一门课"
        />
      ) : (
        <div className={CARD_GRID_CLASS}>
          {courses.map((course) => {
            const readiness = badges.get(course.id)
            const tag = courseStatusTagOf(readiness ? { ...course, readiness } : course)
            const progress = Math.round(progressOf(course) * 100)
            return (
              <article
                className="group relative flex min-h-[132px] flex-col gap-2.5 overflow-hidden rounded-xl border border-line bg-bg p-4 transition-[border-color,box-shadow] duration-150 hover:border-pri hover:shadow-[0_4px_16px_rgba(16,24,40,0.08)]"
                key={course.id}
                style={{ '--cover-hue': coverHueOf(course.id) } as CSSProperties}
              >
                <Link
                  className="absolute inset-0 z-[1] rounded-[inherit]"
                  href={routes.workbench.course(course.id)}
                  aria-label={`进入课程 ${course.title}`}
                />
                <div className={COVER_CLASS} aria-hidden="true">
                  {course.coverUrl ? (
                    <img
                      src={course.coverUrl}
                      alt=""
                      loading="lazy"
                      className="absolute inset-0 size-full object-cover"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none'
                      }}
                    />
                  ) : null}
                  <span className={MONO_CLASS}>{Array.from(course.title)[0] ?? '课'}</span>
                </div>
                <div className="flex min-w-0 items-center gap-2 pr-14">
                  <b className="min-w-0 flex-1 truncate text-[14.5px]">{course.title}</b>
                  <StatusBadge tone={COURSE_STATUS_TONE[tag.tone]} dot={false} className="shrink-0">
                    {tag.text}
                  </StatusBadge>
                </div>
                <div className="text-xs leading-[1.7] text-mut">
                  {courseScaleOf(course)} · {formatTime(course.createdAt)}
                </div>
                {course.sectionCount > 0 ? (
                  <Progress value={progress} aria-label="制作进度" />
                ) : null}
                <span className={CARD_ACTS_CLASS}>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    title="封面"
                    aria-label={`设置封面 ${course.title}`}
                    onClick={() => setCoverEditing(course)}
                  >
                    <ImageIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    title="改名"
                    aria-label={`改名 ${course.title}`}
                    onClick={() => setRenaming(course)}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="text-destructive hover:text-destructive"
                    title="删除"
                    aria-label={`删除 ${course.title}`}
                    onClick={() => setDeleting(course)}
                  >
                    <X />
                  </Button>
                </span>
              </article>
            )
          })}
        </div>
      )}

      <RenameDialog course={renaming} onClose={() => setRenaming(null)} onDone={refresh} />
      <DeleteDialog course={deleting} onClose={() => setDeleting(null)} onDone={refresh} />
      <CoverDialog
        courseId={coverEditing?.id ?? null}
        title={coverEditing?.title}
        coverUrl={coverEditing?.coverUrl ?? null}
        onClose={closeCover}
        onUpdated={() => setCoverEdited(true)}
      />
    </section>
  )
}

/** 改名弹窗：一行输入，保存即 PATCH。 */
function RenameDialog({
  course,
  onClose,
  onDone,
}: {
  course: CourseSummaryView | null
  onClose: () => void
  onDone: () => void
}) {
  const [title, setTitle] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const action = usePendingAction()
  const busy = action.isPending('rename')

  // 打开（course 到位）即填入当前课程名；受控 open 变化不触发 onOpenChange
  useEffect(() => {
    if (course) {
      setTitle(course.title)
      setFailure(null)
    }
  }, [course])

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!course || !title.trim() || busy) return
    void action.run('rename', () => renameCourse(course.id, title.trim()), {
      errorMessage: '改名失败，请稍后再试',
      onSuccess: () => {
        onClose()
        onDone()
      },
      onError: setFailure,
    })
  }

  return (
    <FormDialog
      open={course !== null}
      onOpenChange={(open) => !open && !busy && onClose()}
      title="课程改名"
      size="sm"
      onSubmit={submit}
      footer={
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={busy || !title.trim() || title.trim() === course?.title}>
            {busy ? '保存中…' : '保存'}
          </Button>
        </>
      }
    >
      {failure ? (
        <Notice tone="error" className="mb-3.5">
          {failure}
        </Notice>
      ) : null}
      <Field label="课程名称" htmlFor="rename-title">
        <Input
          id="rename-title"
          value={title}
          maxLength={120}
          onChange={(e) => setTitle(e.target.value)}
          autoFocus
        />
      </Field>
    </FormDialog>
  )
}

/** 删除确认：说明级联后果，确认才删。 */
function DeleteDialog({
  course,
  onClose,
  onDone,
}: {
  course: CourseSummaryView | null
  onClose: () => void
  onDone: () => void
}) {
  const [failure, setFailure] = useState<string | null>(null)
  const action = usePendingAction()
  const busy = action.isPending('delete')

  useEffect(() => {
    if (course) setFailure(null)
  }, [course])

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!course || busy) return
    void action.run(
      'delete',
      () =>
        deleteCourse(course.id).catch((err: unknown) => {
          // 非 ApiError（fetch 网络层异常：超时 / 连接重置）时透出原始信息，
          // 便于区分「接口报错」与「网络没到服务端」。
          throw new Error(
            err instanceof ApiError ? err.message : `删除失败：${String(err instanceof Error ? err.message : err)}`,
          )
        }),
      {
        onSuccess: () => {
          onClose()
          onDone()
        },
        onError: setFailure,
      },
    )
  }

  return (
    <FormDialog
      open={course !== null}
      onOpenChange={(open) => !open && !busy && onClose()}
      title="删除课程"
      description={
        <>
          将删除课程<b>{course ? `「${course.title}」` : ''}</b>
          ，连同它的全部素材、方案、生产产物与 Agent 对话记录，<b>不可恢复</b>。
        </>
      }
      size="sm"
      onSubmit={submit}
      footer={
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" variant="destructive" disabled={busy}>
            {busy ? '删除中…' : '确认删除'}
          </Button>
        </>
      }
    >
      {failure ? <Notice tone="error">{failure}</Notice> : null}
    </FormDialog>
  )
}
