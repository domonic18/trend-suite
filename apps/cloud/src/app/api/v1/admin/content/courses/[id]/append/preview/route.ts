import { idShape, materialAppendPreviewResponse, workbenchRoles } from '@trend-suite/contracts'
import { getMaterialAppendPreview } from '@/server/production/append/service'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /v1/admin/content/courses/[id]/append/preview?assetId=：追加素材影响面只读预览
 * （哪些节会被重评 + 活跃态 + 历史决策）。
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id } = await params
    const assetId = new URL(req.url).searchParams.get('assetId') ?? ''
    if (!idShape.mediaAsset.test(assetId)) {
      throw badRequest('缺少素材 id', { path: 'assetId', message: '请重新选择素材' })
    }
    const result = await getMaterialAppendPreview(user, id, assetId)
    return json(materialAppendPreviewResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
