import type { Metadata } from 'next'

export const metadata: Metadata = { title: '运营控制台' }

export default function OpsLayout({ children }: { children: React.ReactNode }) {
  return children
}
