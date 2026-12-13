'use client'

import { useParams } from 'next/navigation'
import { useSession } from '@/features/accounts/SessionProvider'
import { RunTraceViewer } from '@/features/observability/ui/RunTraceViewer'

export default function OpsRunDetailPage() {
  const { user } = useSession()
  const params = useParams<{ runId: string }>()
  if (!user || !params.runId) return null
  return <RunTraceViewer runId={decodeURIComponent(params.runId)} />
}
