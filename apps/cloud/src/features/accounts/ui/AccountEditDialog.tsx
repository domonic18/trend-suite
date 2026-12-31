'use client'

import { useEffect, useId, useState } from 'react'
import type { AccountListItem, UpdateAccountRequest, UserRole } from '@trend-suite/contracts'
import { ApiError } from '@/features/lib/http'
import { updateOpsAccount } from '../api'
import { Notice } from '@/components/ops/feedback'
import { Field, FieldGrid } from '@/components/ops/field'
import { FormDialog } from '@/components/ops/form-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ROLE_LABEL } from './AccountCreateDialog'

const PHONE_RE = /^1[3-9]\d{9}$/

/** 编辑账号资料弹窗（运营台需求 A2）：显示名 / 角色 / 学员手机号。 */
export function AccountEditDialog({
  account,
  onOpenChange,
  assignableRoles,
  isSelf,
  onSaved,
}: {
  account: AccountListItem | null
  onOpenChange: (open: boolean) => void
  assignableRoles: readonly UserRole[]
  /** 是否在编辑自己（不能改自己的角色）。 */
  isSelf: boolean
  onSaved: (message: string) => void
}) {
  const id = useId()
  const [name, setName] = useState('')
  const [role, setRole] = useState<UserRole>('student')
  const [phone, setPhone] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!account) return
    setName(account.displayName ?? '')
    setRole(account.role)
    setPhone(account.phone ?? '')
    setError(null)
  }, [account])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!account) return
    setError(null)
    const trimmed = name.trim()
    const nextName = trimmed === '' ? null : trimmed
    const phoneTrimmed = phone.trim()
    const nextPhone = phoneTrimmed === '' ? null : phoneTrimmed
    if (nextPhone !== null && !PHONE_RE.test(nextPhone)) {
      setError('手机号格式不正确（11 位大陆手机号）')
      return
    }
    const patch: UpdateAccountRequest = {}
    if (nextName !== account.displayName) patch.displayName = nextName
    if (role !== account.role) patch.role = role
    if (role === 'student' && nextPhone !== account.phone) patch.phone = nextPhone
    if (patch.displayName === undefined && patch.role === undefined && patch.phone === undefined) {
      setError('没有需要保存的修改')
      return
    }
    setBusy(true)
    try {
      await updateOpsAccount(account.id, patch)
      onSaved(`已更新账号「${account.username}」`)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  const roleOptions = assignableRoles.includes(role) ? assignableRoles : [role, ...assignableRoles]

  return (
    <FormDialog
      open={account !== null}
      onOpenChange={(next) => {
        if (!next && !busy) onOpenChange(false)
      }}
      title={`编辑资料 · ${account?.displayName ?? account?.username}`}
      description="只改显示名、角色与（学员）手机号；开通课程权限 / 停用请用行内「更多」菜单。"
      onSubmit={submit}
      footer={
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? '保存中…' : '保存'}
          </Button>
        </>
      }
    >
      {error ? (
        <Notice tone="error" className="mb-3.5">
          {error}
        </Notice>
      ) : null}
      <FieldGrid>
        <Field label="显示名" htmlFor={`${id}-display`} hint="留空表示清除显示名。">
          <Input
            id={`${id}-display`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={64}
          />
        </Field>
        <Field
          label="角色"
          htmlFor={`${id}-role`}
          required
          hint={isSelf ? '不能修改自己的角色。' : undefined}
        >
          <Select value={role} onValueChange={(v) => setRole(v as UserRole)} disabled={isSelf}>
            <SelectTrigger id={`${id}-role`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {roleOptions.map((option) => (
                <SelectItem key={option} value={option}>
                  {ROLE_LABEL[option]}（{option}）
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {role === 'student' ? (
          <Field label="手机号" htmlFor={`${id}-phone`} hint="留空表示清除手机号。" className="sm:col-span-2">
            <Input
              id={`${id}-phone`}
              type="tel"
              inputMode="numeric"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={11}
              autoComplete="off"
            />
          </Field>
        ) : null}
      </FieldGrid>
    </FormDialog>
  )
}
