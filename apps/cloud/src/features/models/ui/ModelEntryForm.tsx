'use client'

import { memo, useId } from 'react'
import {
  MODEL_PROVIDERS,
  OTHER_PROVIDER,
  findProviderPreset,
  isPresetBaseUrl,
  providerBaseUrl,
  allowedProtocols,
  availableProtocols,
  PURPOSE_LABELS,
  PROTOCOL_LABELS,
  type EntryForm,
} from '../providers'
import type { ModelProtocol, ModelPurpose } from '@trend-suite/contracts'
import { Field, FieldGrid, SwitchRow } from '@/components/ops/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/** 历史手填供应商（既非预置也未标「其他」）在下拉里的占位值前缀。 */
const LEGACY_PREFIX = '__legacy__:'

/**
 * 模型条目表单主体（弹窗骨架由 FormDialog 提供，这里只出字段）：
 * 名称 / 供应商 / 用途 / 协议 / 模型名 / Base URL / 密钥 / 默认条目。
 */
export const ModelEntryForm = memo(function ModelEntryForm(props: {
  form: EntryForm
  setForm: (next: EntryForm) => void
}) {
  const { form } = props
  const id = useId()
  const preset = findProviderPreset(form.provider)
  const legacyProvider = !form.custom && !preset && form.provider !== ''

  /** 协议变了，地址跟着换成该厂商该协议的端点；手填地址不动。 */
  function syncProtocol(next: EntryForm, protocol: ModelProtocol): EntryForm {
    const picked = findProviderPreset(next.provider)
    const endpoint = picked ? providerBaseUrl(picked, protocol) : null
    const baseUrlUsable = next.baseUrl === '' || isPresetBaseUrl(next.baseUrl)
    return {
      ...next,
      protocol,
      baseUrl: baseUrlUsable && endpoint ? endpoint : next.baseUrl,
    }
  }

  /** 用途 toggle：至少一项；协议随所选用途交集收缩（当前协议不在交集内则重置为交集第一个）。 */
  function togglePurpose(purpose: ModelPurpose) {
    const next = form.purposes.includes(purpose)
      ? form.purposes.filter((p) => p !== purpose)
      : [...form.purposes, purpose]
    if (next.length === 0) return
    const allowed = allowedProtocols(next)
    const protocol = allowed.includes(form.protocol) ? form.protocol : (allowed[0] ?? 'openai')
    props.setForm(syncProtocol({ ...form, purposes: next }, protocol))
  }

  /** 选厂商：填协议（厂商支持 ∩ 用途允许）与该协议对应的端点地址。 */
  function pickProvider(provider: string) {
    if (provider.startsWith(LEGACY_PREFIX)) return
    if (provider === '') {
      props.setForm({ ...form, provider: '', custom: false })
      return
    }
    if (provider === OTHER_PROVIDER) {
      // 自定义供应商：清空预置，名称由用户在「供应商名称」里手填
      props.setForm({ ...form, provider: '', custom: true })
      return
    }
    const picked = findProviderPreset(provider)
    if (!picked) {
      props.setForm({ ...form, provider, custom: false })
      return
    }
    const usable = availableProtocols(form.purposes, picked)
    const protocol = usable.includes(picked.protocol) ? picked.protocol : (usable[0] ?? form.protocol)
    const endpoint = providerBaseUrl(picked, protocol)
    const baseUrlUsable = form.baseUrl === '' || isPresetBaseUrl(form.baseUrl)
    props.setForm({
      ...form,
      provider: picked.label,
      custom: false,
      protocol,
      baseUrl: baseUrlUsable && endpoint ? endpoint : form.baseUrl,
    })
  }

  /** 切协议：地址跟着换成该厂商该协议的端点（手填地址不动）。 */
  function pickProtocol(protocol: ModelProtocol) {
    props.setForm(syncProtocol(form, protocol))
  }

  const protocolOptions = availableProtocols(form.purposes, preset)

  return (
    <FieldGrid>
      <Field label="名称" htmlFor={`${id}-name`} required>
        <Input
          id={`${id}-name`}
          value={form.name}
          maxLength={64}
          placeholder="如：生产主力"
          onChange={(e) => props.setForm({ ...form, name: e.target.value })}
        />
      </Field>

      <Field label="供应商" htmlFor={`${id}-provider`} required>
        <Select
          value={form.custom ? OTHER_PROVIDER : preset ? preset.value : legacyProvider ? `${LEGACY_PREFIX}${form.provider}` : ''}
          onValueChange={pickProvider}
        >
          <SelectTrigger id={`${id}-provider`} className="w-full">
            <SelectValue placeholder="请选择供应商" />
          </SelectTrigger>
          <SelectContent>
            {legacyProvider ? (
              <SelectItem value={`${LEGACY_PREFIX}${form.provider}`}>{form.provider}</SelectItem>
            ) : null}
            {MODEL_PROVIDERS.map((p) => (
              <SelectItem key={p.value} value={p.value}>
                {p.label}
              </SelectItem>
            ))}
            <SelectItem value={OTHER_PROVIDER}>其他（手动填写）</SelectItem>
          </SelectContent>
        </Select>
      </Field>

      {form.custom ? (
        <Field label="供应商名称" htmlFor={`${id}-provider-name`} required className="sm:col-span-2">
          <Input
            id={`${id}-provider-name`}
            value={form.provider}
            maxLength={64}
            placeholder="如：硅基流动"
            onChange={(e) => props.setForm({ ...form, provider: e.target.value })}
          />
        </Field>
      ) : null}

      <Field
        label="用途（可多选，至少一项）"
        required
        hint="用途决定它能绑到哪些任务槽位；多选时协议取各用途的交集。"
        className="sm:col-span-2"
      >
        <div role="group" aria-label="用途" className="flex flex-wrap gap-1.5">
          {(Object.keys(PURPOSE_LABELS) as ModelPurpose[]).map((purpose) => {
            const pressed = form.purposes.includes(purpose)
            return (
              <button
                key={purpose}
                type="button"
                aria-pressed={pressed}
                className={
                  pressed
                    ? 'h-7 cursor-pointer rounded-[8px] border border-primary bg-pri-soft px-3 text-[12.5px] font-semibold text-primary'
                    : 'h-7 cursor-pointer rounded-[8px] border border-line bg-bg px-3 text-[12.5px] text-mut hover:text-ink'
                }
                onClick={() => togglePurpose(purpose)}
              >
                {PURPOSE_LABELS[purpose]}
              </button>
            )
          })}
        </div>
      </Field>

      <Field label="调用协议" htmlFor={`${id}-protocol`} required>
        <Select value={form.protocol} onValueChange={(v) => pickProtocol(v as ModelProtocol)}>
          <SelectTrigger id={`${id}-protocol`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {protocolOptions.map((protocol) => (
              <SelectItem key={protocol} value={protocol}>
                {PROTOCOL_LABELS[protocol]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label="模型名" htmlFor={`${id}-model`} required>
        <Input
          id={`${id}-model`}
          value={form.model}
          list={`${id}-model-examples`}
          maxLength={128}
          placeholder="如：MiniMax-M2.1"
          onChange={(e) => props.setForm({ ...form, model: e.target.value })}
        />
        <datalist id={`${id}-model-examples`}>
          {(preset?.modelExamples ?? []).map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </Field>

      <Field
        label="Base URL"
        htmlFor={`${id}-base-url`}
        hint="选预置厂商后自动填入该协议端点，可手改；换协议时预置地址会跟着换。"
        className="sm:col-span-2"
      >
        <Input
          id={`${id}-base-url`}
          value={form.baseUrl}
          maxLength={255}
          placeholder="https://api.example.com"
          onChange={(e) => props.setForm({ ...form, baseUrl: e.target.value })}
        />
      </Field>

      <Field
        label="密钥"
        htmlFor={`${id}-api-key`}
        hint={form.id ? '留空即保留原密钥。' : '新建可留空，先建条目后补密钥。'}
        className="sm:col-span-2"
      >
        <Input
          id={`${id}-api-key`}
          type="password"
          autoComplete="new-password"
          value={form.apiKey}
          maxLength={512}
          placeholder={form.id ? '留空即保留原密钥' : 'API Key'}
          onChange={(e) => props.setForm({ ...form, apiKey: e.target.value })}
        />
      </Field>

      <SwitchRow
        id={`${id}-default`}
        label="设为默认条目"
        description="同一用途下只会有一个默认条目；素材转写用的是「语音转写」用途的默认条目。"
        checked={form.isDefault}
        onCheckedChange={(checked) => props.setForm({ ...form, isDefault: checked })}
        className="sm:col-span-2"
      />
    </FieldGrid>
  )
})
