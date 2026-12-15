'use client'

import { useParams } from 'next/navigation'
import { SectionPreview } from '@/features/courseware/ui/SectionPreview'
import { ReadinessChip } from '@/features/production/ui/readiness/ReadinessChip'

/** 分节正文预览（生产阶段下钻）；顶栏挂课程就绪度芯片（T15）。 */
export default function SectionPreviewPage() {
  const params = useParams<{ courseId: string; sectionId: string }>()
  return (
    <SectionPreview
      courseId={params.courseId}
      sectionId={params.sectionId}
      top={({ bodyHash }) => (
        <ReadinessChip courseId={params.courseId} refreshKey={bodyHash} currentSectionId={params.sectionId} />
      )}
    />
  )
}
