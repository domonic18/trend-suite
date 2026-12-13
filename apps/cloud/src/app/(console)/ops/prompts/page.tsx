'use client'

import { useSession } from '@/features/accounts/SessionProvider'
import { PromptsBrowser } from '@/features/prompts/ui/PromptsBrowser'

export default function OpsPromptsPage() {
  const { user } = useSession()
  if (!user) return null
  return <PromptsBrowser />
}
