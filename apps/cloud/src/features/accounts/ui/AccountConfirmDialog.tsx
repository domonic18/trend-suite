'use client'

import { useState } from 'react'
import type { AccountListItem } from '@trend-suite/contracts'
import { ApiError } from '@/features/lib/http'
import { updateOpsAccount } from '../api'
import { ConfirmDialog } from '@/components/ops/form-dialog'

/** 需要确认弹窗的行内操作：取消开通（课程权限）、停用 / 启用（账号状态）。 */
export type PendingAccountAction = { item: AccountListItem; kind: 'revoke' | 'disable' | 'enable' }

const COPY: Record<
  PendingAccountAction['kind'],
  { title: (name: string) => string; description: string; confirm: string }
> = {
  revoke: {
    title: (name) => `取消学员「${name}」的课程权限？`,
    description:
      '取消后该学员的学习类请求立即被拒绝（现有登录保持有效，客户端回到未开通提示）；可随时重新开通。',
    confirm: '确认取消开通',
  },
  disable: {
    title: (name) => `停用账号「${name}」？`,
    description: '停用后该账号现有登录、设备访问与刷新令牌立即失效，且无法再登录；可随时重新启用。',
    confirm: '确认停用',
  },
  enable: {
    title: (name) => `启用账号「${name}」？`,
    description: '启用后该账号可重新登录并保留原有课程权限状态；此前被吊销的会话与设备令牌不会复活，需要重新登录。',
    confirm: '确认启用',
  },
}

/** 取消开通 / 停用 / 启用的确认弹窗（运营台需求 A2）：危险动作用红色确认。 */
export function AccountConfirmDialog({
  pending,
  onOpenChange,
  onConfirmed,
  onFailed,
}: {
  pending: PendingAccountAction | null
  onOpenChange: (open: boolean) => void
  onConfirmed: (message: string) => void
  onFailed: (message: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const copy = pending ? COPY[pending.kind] : null

  async function confirm() {
    if (!pending) return
    const { item, kind } = pending
    setBusy(true)
    try {
      if (kind === 'revoke') {
        await updateOpsAccount(item.id, { courseAccess: false })
        onConfirmed(`已取消「${item.username}」的课程权限，其学习请求将立即被拒绝`)
      } else if (kind === 'disable') {
        await updateOpsAccount(item.id, { status: 'disabled' })
        onConfirmed(`已停用账号「${item.username}」，其现有登录与设备令牌已失效`)
      } else {
        await updateOpsAccount(item.id, { status: 'active' })
        onConfirmed(`已启用账号「${item.username}」`)
      }
      onOpenChange(false)
    } catch (err) {
      onOpenChange(false)
      onFailed(err instanceof ApiError ? err.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <ConfirmDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onOpenChange(false)
      }}
      title={pending && copy ? copy.title(pending.item.username) : ''}
      description={copy?.description ?? ''}
      confirmLabel={busy ? '处理中…' : (copy?.confirm ?? '确认')}
      destructive={pending?.kind !== 'enable'}
      onConfirm={() => {
        if (!busy) void confirm()
      }}
    />
  )
}
