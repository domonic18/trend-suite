'use client'

import { routes } from '@/lib/routes'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useCourses } from '@/features/content/ui/CoursesProvider'
import dynamic from 'next/dynamic'
import { CourseWorkspaceSkeleton } from '@/features/content/ui/OutlineSkeleton'
import { OutlineStage } from '@/features/content/ui/OutlineStage'
import { PlanPanel } from '@/features/content/ui/PlanPanel'

/** 制作态按需加载：klinecharts 与课件产物等重依赖只进制作态 chunk——
 * 方案期进课不下载（课程页 First Load 426kB 的主因）。 */
const ProductionStudio = dynamic(
  () => import('@/features/production/ui/ProductionStudio').then((m) => m.ProductionStudio),
  { loading: () => <CourseWorkspaceSkeleton /> },
)

/**
 * 课程工作台（Sasan 式合一，arch/08 §1）：课程只有一个 URL——进入即工作台，
 * 按课程阶段原地渲染形态，URL 全程不变：
 * - 大纲未确认（planStatus != approved 且未点过「确认大纲」）：**单列大纲
 *   生成页**（教师端需求 T8 大纲优先交互）——生成中骨架卡、生成完卡片编辑，
 *   底部「确认大纲，开始制作」= 批准并进入制作；Agent 对话还不是主界面。
 * - 大纲已确认但方案未批准（planAcked，存量课程：确认与批准曾是两步）：
 *   Agent 方案对话 + 大纲工作区，批准确认卡在对话里，批准后本组件经
 *   courses.refresh() 看到 planStatus 变 approved，**原地切换**为制作形态。
 * - 制作期（approved）：制作对话 + 产物工作区。
 *
 * 阶段切换不换页：没有中间跳转、没有二次加载——刷新也只发生在进课一次。
 *
 * 两期是**同一条对话**（一课一线程，arch/08 §2）：切换形态不换线程，
 * 方案阶段的对话留在流里，对话流上以「本轮制作开始」分隔。
 */
export function CourseWorkspace({
  courseId,
  userName = '教师',
}: {
  courseId: string
  userName?: string
}) {
  const router = useRouter()
  const { courses, loading, refresh: refreshCourses } = useCourses()
  const course = courses.find((item) => item.id === courseId)

  useEffect(() => {
    if (!loading && !course) router.replace(routes.workbench.index)
  }, [loading, course, router])

  // 课程未就绪（列表加载中 / 不存在待跳转）统一骨架——跳转由 effect 兜底
  if (!course) return <CourseWorkspaceSkeleton />

  if (course.planStatus === 'approved') {
    return (
      <ProductionStudio
        courseId={courseId}
        userName={userName}
        coverUrl={course.coverUrl}
        coursewareFormat={course.coursewareFormat}
        onCourseChanged={() => void refreshCourses()}
      />
    )
  }
  if (course.planAcked) {
    return <PlanPanel courseId={courseId} userName={userName} />
  }
  return <OutlineStage courseId={courseId} courseTitle={course.title} />
}
