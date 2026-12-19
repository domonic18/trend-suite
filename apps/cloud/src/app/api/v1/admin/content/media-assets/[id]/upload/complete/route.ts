import { mediaAssetView, workbenchRoles } from '@trend-suite/contracts'
import { completeUpload } from '@/server/pipeline/service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * 直传确认（COS 模式，arch/05 §3.1）：预签名 PUT 成功后由浏览器调用，
 * 服务端校验对象字节数 / 摘要 / 媒体流与时长后落「已上传」。
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id } = await context.params
    const asset = await completeUpload(user, id)
    return json(mediaAssetView.parse(asset))
  } catch (err) {
    return errorResponse(err)
  }
}
