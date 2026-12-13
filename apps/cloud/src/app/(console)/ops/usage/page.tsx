'use client'

import { useSession } from '@/features/accounts/SessionProvider'
import { UsageAnalyticsPanel } from '@/features/observability/ui/UsageAnalyticsPanel'

export default function OpsUsagePage() {
  const { user } = useSession()
  if (!user) return null
  return <UsageAnalyticsPanel isProducer={user.role === 'producer'} />
}
