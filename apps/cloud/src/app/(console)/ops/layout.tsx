import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { OpsShell } from '@/features/shell/OpsShell'

export const metadata: Metadata = { title: '运营控制台' }

export const dynamic = 'force-dynamic'

export default function OpsLayout({ children }: { children: ReactNode }) {
  return <OpsShell>{children}</OpsShell>
}
