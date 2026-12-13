'use client'

import { Suspense } from 'react'
import { useSession } from '@/features/accounts/SessionProvider'
import { RunsListPanel } from '@/features/observability/ui/RunsListPanel'

export default function OpsRunsPage() {
  const { user } = useSession()
  if (!user) return null
  return (
    <Suspense fallback={null}>
      <RunsListPanel isProducer={user.role === 'producer'} />
    </Suspense>
  )
}
