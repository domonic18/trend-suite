import { listStudentCourses, requireEntitledDeviceUser } from '@/server/student/service'
import { errorResponse } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET /v1/catalog/courses：学员可见的已发布课程（含个人学习进度）。 */
export async function GET(req: Request) {
  try {
    const identity = await requireEntitledDeviceUser(req)
    return await listStudentCourses(identity)
  } catch (err) {
    return errorResponse(err)
  }
}
