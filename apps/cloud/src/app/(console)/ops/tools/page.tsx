'use client'

import { useSession } from '@/features/accounts/SessionProvider'
import { ToolCatalogPanel } from '@/features/agent-tools/ui/ToolCatalogPanel'

export default function OpsToolsPage() {
  const { user } = useSession()
  if (!user) return null
  return <ToolCatalogPanel />
}
