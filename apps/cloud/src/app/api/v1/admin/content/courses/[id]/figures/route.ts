import { courseFiguresResponse, workbenchRoles } from '@trend-suite/contracts'
import { listCourseFigureViews } from '@/server/content/textbook/edit-service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET …/courses/[id]/figures：课程图示库（素材库面板），换图时按 id 选用、跨节可选。 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id } = await params
    const result = await listCourseFigureViews(user, id)
    return json(courseFiguresResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
