import { handleMcpHttpPost, handleMcpMethodNotAllowed } from '@/server/mcp/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  return handleMcpHttpPost(req)
}

export function GET() {
  return handleMcpMethodNotAllowed()
}

export function DELETE() {
  return handleMcpMethodNotAllowed()
}
