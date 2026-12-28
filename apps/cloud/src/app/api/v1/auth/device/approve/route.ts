import { htmlPage } from '@/server/student/activate-html'
import { approveDeviceCode } from '@/server/student/service'
import { badRequest, errorResponse, HttpError } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /v1/auth/device/approve：授权页表单提交（application/x-www-form-urlencoded）。
 * 核对账号口令后批准设备码；成功与业务失败都返回 HTML 结果页（表单 POST 无 JS）。
 * TODO(门户)：门户上线后改为已登录 Web 会话批准。
 */
export async function POST(req: Request) {
  let userCode = ''
  try {
    const form = await req.formData().catch(() => null)
    if (form === null) throw badRequest('请求必须是表单')
    const input: Record<string, unknown> = {}
    for (const [key, value] of form.entries()) input[key] = typeof value === 'string' ? value : ''
    userCode = typeof input.user_code === 'string' ? input.user_code.trim() : ''
    return await approveDeviceCode(req, input)
  } catch (err) {
    if (err instanceof HttpError) {
      const back =
        userCode === '' ? '/activate' : `/activate?user_code=${encodeURIComponent(userCode)}`
      return htmlPage('授权失败', err.message, {
        status: err.status,
        link: { href: back, label: '返回重试' },
      })
    }
    return errorResponse(err)
  }
}
