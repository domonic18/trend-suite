'use client'

import { useEffect, useId, useState } from 'react'
import type { AccountListItem } from '@trend-suite/contracts'
import { ApiError } from '@/features/lib/http'
import { resetOpsAccountPassword } from '../api'
import { Notice } from '@/components/kit/feedback'
import { Field } from '@/components/kit/field'
import { FormDialog } from '@/components/kit/form-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

/** 重置密码弹窗（运营台需求 A2）。 */
export function AccountPasswordDialog({
  account,
  onOpenChange,
  onDone,
}: {
  account: AccountListItem | null
  onOpenChange: (open: boolean) => void
  onDone: (message: string) => void
}) {
  const id = useId()
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!account) return
    setPassword('')
    setError(null)
  }, [account])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!account) return
    setError(null)
    if (password.length < 8) {
      setError('新口令至少 8 个字符')
      return
    }
    setBusy(true)
    try {
      await resetOpsAccountPassword(account.id, password)
      onDone(`已重置「${account.username}」的口令，该账号现有登录已失效`)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '重置密码失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <FormDialog
      open={account !== null}
      onOpenChange={(next) => {
        if (!next && !busy) onOpenChange(false)
      }}
      title={`重置「${account?.username}」的密码`}
      description="保存后旧口令立即失效，该账号现有登录与设备令牌全部吊销，需用新口令重新登录。"
      size="sm"
      onSubmit={submit}
      footer={
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? '重置中…' : '重置密码'}
          </Button>
        </>
      }
    >
      {error ? (
        <Notice tone="error" className="mb-3.5">
          {error}
        </Notice>
      ) : null}
      <Field label="新口令" htmlFor={`${id}-password`} required hint="至少 8 个字符。">
        <Input
          id={`${id}-password`}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          maxLength={256}
        />
      </Field>
    </FormDialog>
  )
}
