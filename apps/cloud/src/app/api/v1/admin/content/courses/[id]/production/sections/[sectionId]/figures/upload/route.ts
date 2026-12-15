import { figureUploadResponse, workbenchRoles } from '@trend-suite/contracts'
import { FIGURE_UPLOAD_MAX_BYTES, uploadFigureImage } from '@/server/content/textbook/edit-service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json, payloadTooLarge } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * PUT …/figures/upload?name=<文件名>：图片一步直传（raw body ≤5MB）——落一张
 * uploaded 图示进本节素材库，不自动替换正文；类型按字节魔数识别，不信任扩展名。
 */
export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string; sectionId: string }> },
) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id, sectionId } = await params
    const declared = Number(req.headers.get('content-length') ?? '0')
    if (Number.isFinite(declared) && declared > FIGURE_UPLOAD_MAX_BYTES) {
      throw payloadTooLarge('图片不能超过 5MB')
    }
    const bytes = new Uint8Array(await req.arrayBuffer())
    const name = new URL(req.url).searchParams.get('name') ?? ''
    const result = await uploadFigureImage(user, id, sectionId, bytes, name)
    return json(figureUploadResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
