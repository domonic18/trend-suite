'use client'

import { useParams } from 'next/navigation'
import { SectionEditor } from '@/features/production/ui/editor/SectionEditor'

/** 分节正文预览（生产阶段下钻）：顶栏挂课程就绪度芯片（T15），producer/admin 可就地轻量编辑（T17）。 */
export default function SectionPreviewPage() {
  const params = useParams<{ courseId: string; sectionId: string }>()
  return <SectionEditor courseId={params.courseId} sectionId={params.sectionId} />
}
