'use client'

import { useId } from 'react'
import type { McpAuthKind, McpLane, McpTestResultView, McpTransport } from '@trend-suite/contracts'
import { CheckCircle2, XCircle } from 'lucide-react'
import { toggleLane, type ServerFormState } from '../server-form'
import { Field, FieldGrid, SwitchRow } from '@/components/kit/field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const LANE_OPTIONS: readonly { lane: McpLane; label: string }[] = [
  { lane: 'chat', label: '教师对话（方案规划与制作对话）' },
  { lane: 'section', label: '逐节生产（单节 Agent）' },
]

/**
 * 外部 MCP 服务表单主体（弹窗内容）：连接信息 + 挂载车道 + 启用开关 + 连通性探测。
 * 探测只读不落库，结果就地显示；提交与探测都由面板经 props 驱动。
 */
export function McpServerForm({
  form,
  setForm,
  probe,
}: {
  form: ServerFormState
  setForm: (next: ServerFormState) => void
  probe: {
    pending: boolean
    result: McpTestResultView | null
    onProbe: () => void
  }
}) {
  const id = useId()
  return (
    <FieldGrid>
      <Field label="服务名称" htmlFor={`${id}-name`} required className="sm:col-span-2">
        <Input
          id={`${id}-name`}
          value={form.name}
          placeholder="如：研报检索服务"
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
      </Field>

      <Field label="传输协议" htmlFor={`${id}-transport`} required>
        <Select
          value={form.transport}
          onValueChange={(value) => setForm({ ...form, transport: value as McpTransport })}
        >
          <SelectTrigger id={`${id}-transport`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="streamable_http">Streamable HTTP（推荐）</SelectItem>
            <SelectItem value="sse">旧版 SSE</SelectItem>
          </SelectContent>
        </Select>
      </Field>

      <Field label="认证方式" htmlFor={`${id}-auth-kind`} required>
        <Select value={form.authKind} onValueChange={(value) => setForm({ ...form, authKind: value as McpAuthKind })}>
          <SelectTrigger id={`${id}-auth-kind`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">无认证</SelectItem>
            <SelectItem value="bearer">Bearer 令牌</SelectItem>
          </SelectContent>
        </Select>
      </Field>

      <Field label="服务地址" htmlFor={`${id}-url`} required className="sm:col-span-2">
        <Input
          id={`${id}-url`}
          value={form.url}
          placeholder="https://mcp.example.com/mcp 或 http://127.0.0.1:9000/mcp"
          onChange={(e) => setForm({ ...form, url: e.target.value })}
        />
      </Field>

      {form.authKind === 'bearer' ? (
        <Field
          label="Bearer 令牌"
          htmlFor={`${id}-secret`}
          required={!form.id || !form.hasSecret}
          hint={form.id && form.hasSecret ? `留空则沿用已保存令牌（${form.authHint ?? '已配置'}）。` : undefined}
          className="sm:col-span-2"
        >
          <Input
            id={`${id}-secret`}
            type="password"
            autoComplete="new-password"
            value={form.authSecret}
            placeholder={
              form.id && form.hasSecret
                ? `留空则沿用已保存令牌（${form.authHint ?? '已配置'}）`
                : '输入远端服务签发的 Bearer 令牌'
            }
            onChange={(e) => setForm({ ...form, authSecret: e.target.value })}
          />
        </Field>
      ) : null}

      <Field label="挂载车道（至少选一项）" hint="决定这个服务的工具出现在哪些 Agent 车道里。" className="sm:col-span-2">
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {LANE_OPTIONS.map((option) => (
            <label key={option.lane} className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={form.lanes.includes(option.lane)}
                onCheckedChange={(v) => setForm({ ...form, lanes: toggleLane(form.lanes, option.lane, v === true) })}
              />
              {option.label}
            </label>
          ))}
        </div>
      </Field>

      <SwitchRow
        id={`${id}-enabled`}
        label="保存后立即启用"
        description="停用后工具不会挂给任何车道。"
        checked={form.enabled}
        onCheckedChange={(checked) => setForm({ ...form, enabled: checked })}
        className="sm:col-span-2"
      />

      <div className="grid gap-2.5 rounded-md border border-line bg-soft p-3 sm:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-mut">仅做连通性与工具列表探测，不会落库</span>
          <Button type="button" variant="outline" size="sm" disabled={probe.pending} onClick={probe.onProbe}>
            {probe.pending ? '探测中…' : '测试连接并发现工具'}
          </Button>
        </div>

        {probe.result ? (
          <div
            className={
              probe.result.ok
                ? 'grid gap-2 rounded-[8px] bg-success-soft p-2.5 text-[12.5px] leading-relaxed text-success'
                : 'grid gap-2 rounded-[8px] bg-danger-soft p-2.5 text-[12.5px] leading-relaxed text-destructive'
            }
            role="status"
          >
            <div className="flex items-center gap-1.5 font-medium">
              {probe.result.ok ? (
                <>
                  <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                  <span>
                    连接成功（{probe.result.latencyMs}ms）· 发现 {probe.result.toolCount ?? probe.result.tools?.length ?? 0}{' '}
                    个工具{probe.result.serverName ? ` · ${probe.result.serverName}` : ''}
                  </span>
                </>
              ) : (
                <>
                  <XCircle className="size-4 shrink-0" aria-hidden="true" />
                  <span>连接失败：{probe.result.error ?? '未知错误'}</span>
                </>
              )}
            </div>
            {probe.result.ok && probe.result.tools && probe.result.tools.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {probe.result.tools.map((tool) => (
                  <code
                    key={tool.name}
                    className="rounded-[5px] border border-line bg-bg px-1.5 py-0.5 font-mono text-[11px] text-ink"
                  >
                    {tool.name}
                  </code>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </FieldGrid>
  )
}
