import { qualityEvaluateResponse, workbenchRoles } from '@trend-suite/contracts'
import { evaluateSectionQuality } from '@/server/production/quality/service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /v1/admin/content/courses/[id]/production/sections/[sectionId]/quality/evaluate：
 * 按节质量复核（教师端需求 T12）：装配节的纯数据快照 → 复核员按五维量表打分 →
 * 结果落 sections.quality。课程级评估由运维脚本逐节循环调它（单请求不超代理超时）。
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; sectionId: string }> },
) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id, sectionId } = await params
    const quality = await evaluateSectionQuality(user, id, sectionId)
    return json(qualityEvaluateResponse.parse({ quality }))
  } catch (err) {
    return errorResponse(err)
  }
}
