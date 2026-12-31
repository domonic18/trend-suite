'use client'

import { useEffect, useId, useState } from 'react'
import type { ApiTokenScope } from '@trend-suite/contracts'
import { Notice } from '@/components/kit/feedback'
import { Field, FieldGrid } from '@/components/kit/field'
import { FormDialog } from '@/components/kit/form-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export type CreateTokenInput = {
  name: string
  description: string
  scope: ApiTokenScope
  expiresInDays: number | null
}

type CreateTokenForm = {
  name: string
  description: string
  scope: ApiTokenScope
  expiresInDays: string
}

const EMPTY_TOKEN_FORM: CreateTokenForm = {
  name: '',
  description: '',
  scope: 'read',
  expiresInDays: 'never',
}

/**
 * 新建 API 访问令牌弹窗：表单状态与校验留在弹窗内，
 * 提交交给调用方（返回 null 表示成功，非 null 为要展示的失败文案）。
 */
export function CreateTokenDialog({
  open,
  onOpenChange,
  submitting,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  submitting: boolean
  onSubmit: (input: CreateTokenInput) => Promise<string | null>
}) {
  const id = useId()
  const [form, setForm] = useState<CreateTokenForm>(EMPTY_TOKEN_FORM)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setForm(EMPTY_TOKEN_FORM)
      setFormError(null)
    }
  }, [open])

  function close() {
    onOpenChange(false)
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (form.name.trim() === '') {
      setFormError('请填写令牌名称')
      return
    }
    setFormError(null)
    const expiresInDays = form.expiresInDays === 'never' ? null : Number.parseInt(form.expiresInDays, 10)
    const failure = await onSubmit({
      name: form.name.trim(),
      description: form.description.trim(),
      scope: form.scope,
      expiresInDays: Number.isFinite(expiresInDays) ? expiresInDays : null,
    })
    if (failure) {
      setFormError(failure)
      return
    }
    close()
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !submitting) close()
      }}
      title="新建 API 访问令牌"
      description="令牌绑定当前管理员身份；明文仅展示一次，请创建后及时妥善保存。"
      onSubmit={handleSubmit}
      footer={
        <>
          <Button type="button" variant="outline" disabled={submitting} onClick={close}>
            取消
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? '创建中…' : '生成令牌'}
          </Button>
        </>
      }
    >
      {formError ? (
        <Notice tone="error" className="mb-3.5">
          {formError}
        </Notice>
      ) : null}
      <FieldGrid>
        <Field label="令牌名称" htmlFor={`${id}-name`} required>
          <Input
            id={`${id}-name`}
            value={form.name}
            placeholder="如：本机 Claude Code"
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </Field>
        <Field label="用途说明" htmlFor={`${id}-desc`}>
          <Input
            id={`${id}-desc`}
            value={form.description}
            placeholder="选填，如：仅用于查询课程进度"
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </Field>
        <Field label="权限范围" htmlFor={`${id}-scope`} required>
          <Select value={form.scope} onValueChange={(value) => setForm({ ...form, scope: value as ApiTokenScope })}>
            <SelectTrigger id={`${id}-scope`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="read">只读（推荐默认）</SelectItem>
              <SelectItem value="read_write">读写（含微调与起草 / 生产）</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label="有效期" htmlFor={`${id}-expire`} required>
          <Select value={form.expiresInDays} onValueChange={(value) => setForm({ ...form, expiresInDays: value })}>
            <SelectTrigger id={`${id}-expire`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="never">永不过期</SelectItem>
              <SelectItem value="30">30 天</SelectItem>
              <SelectItem value="90">90 天</SelectItem>
              <SelectItem value="365">365 天</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </FieldGrid>
    </FormDialog>
  )
}
