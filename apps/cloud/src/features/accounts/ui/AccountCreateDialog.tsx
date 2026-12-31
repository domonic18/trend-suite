'use client'

import { useEffect, useId, useState } from 'react'
import type { UserRole } from '@trend-suite/contracts'
import { ApiError } from '@/features/lib/http'
import { createOpsAccount } from '../api'
import { Notice } from '@/components/kit/feedback'
import { Field, FieldGrid } from '@/components/kit/field'
import { FormDialog } from '@/components/kit/form-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

const USERNAME_RE = /^[a-z0-9][a-z0-9_.-]*$/
const PHONE_RE = /^1[3-9]\d{9}$/

export const ROLE_LABEL: Record<UserRole, string> = {
  student: '学员',
  producer: '教师',
  operator: '运营',
  admin: '管理员',
}

/** 新建账号弹窗（运营台需求 A2）。 */
export function AccountCreateDialog({
  open,
  onOpenChange,
  assignableRoles,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  assignableRoles: readonly UserRole[]
  onCreated: (message: string) => void
}) {
  const id = useId()
  const [form, setForm] = useState({ username: '', displayName: '', role: 'producer' as UserRole, password: '', phone: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm({
      username: '',
      displayName: '',
      role: assignableRoles.includes('producer') ? 'producer' : (assignableRoles[0] ?? 'student'),
      password: '',
      phone: '',
    })
    setError(null)
    // 只在打开时重置（依赖仅 open）：assignableRoles 变化不应清空已填内容
  }, [open])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    const username = form.username.trim()
    const displayName = form.displayName.trim()
    const phone = form.role === 'student' ? form.phone.trim() : ''
    if (username.length < 3) {
      setError('用户名至少 3 个字符')
      return
    }
    if (!USERNAME_RE.test(username)) {
      setError('用户名只允许小写字母、数字、点、下划线与连字符，且以字母或数字开头')
      return
    }
    if (form.password.length < 8) {
      setError('初始口令至少 8 个字符')
      return
    }
    if (phone !== '' && !PHONE_RE.test(phone)) {
      setError('手机号格式不正确（11 位大陆手机号）')
      return
    }
    setBusy(true)
    try {
      await createOpsAccount({
        username,
        password: form.password,
        role: form.role,
        ...(displayName ? { displayName } : {}),
        ...(phone ? { phone } : {}),
      })
      onCreated(`已创建账号「${username}」`)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '创建账号失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onOpenChange(false)
      }}
      title="新建账号"
      description="学员账号默认未开通课程权限，可登记手机号便于检索；教师 / 运营 / 管理员账号亦在此创建。"
      onSubmit={submit}
      footer={
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? '创建中…' : '创建'}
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
        <Field label="用户名" htmlFor={`${id}-username`} required hint="3–64 个字符，小写字母或数字开头。">
          <Input
            id={`${id}-username`}
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
            autoComplete="off"
            autoCapitalize="none"
            maxLength={64}
          />
        </Field>
        <Field label="显示名" htmlFor={`${id}-display`}>
          <Input
            id={`${id}-display`}
            value={form.displayName}
            onChange={(e) => setForm({ ...form, displayName: e.target.value })}
            maxLength={64}
            placeholder="选填"
          />
        </Field>
        <Field label="角色" htmlFor={`${id}-role`} required>
          <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v as UserRole })}>
            <SelectTrigger id={`${id}-role`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {assignableRoles.map((role) => (
                <SelectItem key={role} value={role}>
                  {ROLE_LABEL[role]}（{role}）
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="手机号" htmlFor={`${id}-phone`} hint={form.role === 'student' ? '学员选填 · 11 位，便于按手机号检索。' : '仅学员可填。'}>
          <Input
            id={`${id}-phone`}
            type="tel"
            inputMode="numeric"
            value={form.role === 'student' ? form.phone : ''}
            disabled={form.role !== 'student'}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            maxLength={11}
            autoComplete="off"
          />
        </Field>
        <Field label="初始口令" htmlFor={`${id}-password`} required hint="至少 8 个字符；创建后对方用它登录，口令只存哈希。" className="sm:col-span-2">
          <Input
            id={`${id}-password`}
            type="password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            autoComplete="new-password"
            maxLength={256}
          />
        </Field>
      </FieldGrid>
    </FormDialog>
  )
}
