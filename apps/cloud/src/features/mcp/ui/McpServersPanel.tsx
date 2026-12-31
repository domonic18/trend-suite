'use client'

import { useCallback, useEffect, useId, useState } from 'react'
import type {
  McpAuthKind,
  McpLane,
  McpServerView,
  McpTestResultView,
  McpTransport,
} from '@trend-suite/contracts'
import { formatDateTime, formatTime } from '@/features/lib/format'
import { CheckCircle2, Plug, Plus, RefreshCw, XCircle } from 'lucide-react'
import { ApiError } from '@/features/lib/http'
import { TestStatusBadge } from '@/features/lib/TestStatusBadge'
import {
  createMcpServer,
  deleteMcpServer,
  listMcpServers,
  refreshMcpServer,
  testMcpServer,
  updateMcpServer,
} from '../api'
import { ACTIONS_CELL_CLASS, ACTIONS_HEAD_CLASS, DataCard, TableSkeleton } from '@/components/ops/data-card'
import { EmptyState, ErrorState, Notice } from '@/components/ops/feedback'
import { Field, FieldGrid, SwitchRow } from '@/components/ops/field'
import { ConfirmDialog, FormDialog } from '@/components/ops/form-dialog'
import { RowActions, type RowActionItem } from '@/components/ops/row-actions'
import { StatusBadge } from '@/components/ops/status-badge'
import { Toolbar, ToolbarCount, ToolbarSpacer } from '@/components/ops/toolbar'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

type ServerFormState = {
  id: string | null
  revision: number | null
  name: string
  transport: McpTransport
  url: string
  authKind: McpAuthKind
  authSecret: string
  hasSecret: boolean
  authHint: string | null
  lanes: McpLane[]
  enabled: boolean
  originalConnectionKey: string
}

const TRANSPORT_LABELS: Record<McpTransport, string> = {
  streamable_http: 'Streamable HTTP',
  sse: '旧版 SSE',
}

const LANE_LABELS: Record<McpLane, string> = {
  chat: '教师对话',
  section: '逐节生产',
}

function emptyForm(): ServerFormState {
  return {
    id: null,
    revision: null,
    name: '',
    transport: 'streamable_http',
    url: '',
    authKind: 'none',
    authSecret: '',
    hasSecret: false,
    authHint: null,
    lanes: ['chat', 'section'],
    enabled: true,
    originalConnectionKey: '',
  }
}

function formFromServer(server: McpServerView): ServerFormState {
  return {
    id: server.id,
    revision: server.revision,
    name: server.name,
    transport: server.transport,
    url: server.url,
    authKind: server.authKind,
    authSecret: '',
    hasSecret: server.hasSecret,
    authHint: server.authHint,
    lanes: [...server.lanes],
    enabled: server.enabled,
    originalConnectionKey: `${server.transport}|${server.url}|${server.authKind}`,
  }
}

/**
 * MCP 服务 · 接入第三方（运营台需求 C1–C3）：服务表 + 与运营配置同一套弹窗骨架。
 */
export function McpServersPanel({ canWrite }: { canWrite: boolean }) {
  const id = useId()
  const [servers, setServers] = useState<McpServerView[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [form, setForm] = useState<ServerFormState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [probeResult, setProbeResult] = useState<McpTestResultView | null>(null)
  const [probing, setProbing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [refreshingIds, setRefreshingIds] = useState<ReadonlySet<string>>(new Set())
  const [togglingIds, setTogglingIds] = useState<ReadonlySet<string>>(new Set())
  const [pendingDelete, setPendingDelete] = useState<McpServerView | null>(null)

  const refresh = useCallback(async () => {
    try {
      setServers(await listMcpServers())
      setLoadError(null)
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : '加载外部 MCP 服务列表失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  function openCreate() {
    setFormError(null)
    setProbeResult(null)
    setForm(emptyForm())
  }

  function openEdit(server: McpServerView) {
    setFormError(null)
    setProbeResult(null)
    setForm(formFromServer(server))
  }

  function closeForm() {
    if (saving) return
    setForm(null)
    setFormError(null)
    setProbeResult(null)
  }

  function toggleFormLane(lane: McpLane, checked: boolean) {
    setForm((prev) => {
      if (!prev) return prev
      const next = checked
        ? [...new Set([...prev.lanes, lane])]
        : prev.lanes.filter((item) => item !== lane)
      return { ...prev, lanes: next }
    })
  }

  async function runFormProbe() {
    if (!form) return
    setFormError(null)
    setProbeResult(null)
    if (!form.url.trim()) {
      setFormError('请先填写服务地址再测试连接')
      return
    }
    setProbing(true)
    try {
      const result = await testMcpServer({
        ...(form.id ? { serverId: form.id } : {}),
        transport: form.transport,
        url: form.url.trim(),
        authKind: form.authKind,
        authSecret: form.authKind === 'bearer' ? form.authSecret : '',
      })
      setProbeResult(result)
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : '连通性探测失败')
    } finally {
      setProbing(false)
    }
  }

  async function submitForm(event: React.FormEvent) {
    event.preventDefault()
    if (!form) return
    if (form.name.trim() === '') {
      setFormError('请填写服务名称')
      return
    }
    if (form.url.trim() === '') {
      setFormError('请填写服务地址')
      return
    }
    if (form.lanes.length === 0) {
      setFormError('请至少勾选一个挂载车道')
      return
    }
    setFormError(null)
    setSaving(true)
    try {
      let saved: McpServerView
      const trimmedUrl = form.url.trim()
      const connectionChanged =
        form.id === null ||
        form.originalConnectionKey !== `${form.transport}|${trimmedUrl}|${form.authKind}` ||
        form.authSecret.trim().length > 0

      if (form.id && form.revision !== null) {
        const trimmedSecret = form.authSecret.trim()
        saved = await updateMcpServer(form.id, {
          revision: form.revision,
          name: form.name.trim(),
          transport: form.transport,
          url: trimmedUrl,
          authKind: form.authKind,
          ...(form.authKind === 'bearer' && trimmedSecret.length > 0
            ? { authSecret: trimmedSecret }
            : {}),
          lanes: form.lanes,
          enabled: form.enabled,
        })
      } else {
        saved = await createMcpServer({
          name: form.name.trim(),
          transport: form.transport,
          url: trimmedUrl,
          authKind: form.authKind,
          authSecret: form.authKind === 'bearer' ? form.authSecret : '',
          lanes: form.lanes,
          enabled: form.enabled,
        })
      }

      if (saved.enabled && connectionChanged) {
        try {
          const refreshed = await refreshMcpServer(saved.id)
          setNotice(
            refreshed.lastTest?.ok
              ? `已保存「${refreshed.name}」并发现 ${refreshed.tools.length} 个工具`
              : `已保存「${refreshed.name}」，但自动拉取工具失败：${refreshed.lastTest?.error ?? '请稍后手动刷新'}`,
          )
        } catch {
          setNotice(`已保存「${saved.name}」`)
        }
      } else {
        setNotice(`已保存「${saved.name}」`)
      }

      setForm(null)
      setProbeResult(null)
      await refresh()
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function runRefresh(server: McpServerView) {
    setActionError(null)
    setRefreshingIds((prev) => new Set(prev).add(server.id))
    try {
      const updated = await refreshMcpServer(server.id)
      setNotice(
        updated.lastTest?.ok
          ? `「${updated.name}」已刷新，共发现 ${updated.tools.length} 个工具`
          : `「${updated.name}」刷新失败：${updated.lastTest?.error ?? '连接异常'}`,
      )
      await refresh()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '刷新工具清单失败')
    } finally {
      setRefreshingIds((prev) => {
        const next = new Set(prev)
        next.delete(server.id)
        return next
      })
    }
  }

  async function toggleEnabled(server: McpServerView, enabled: boolean) {
    setActionError(null)
    setTogglingIds((prev) => new Set(prev).add(server.id))
    try {
      await updateMcpServer(server.id, {
        revision: server.revision,
        enabled,
      })
      setNotice(enabled ? `已启用「${server.name}」` : `已停用「${server.name}」，其工具不再挂给任何车道`)
      await refresh()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '切换启用状态失败')
      await refresh()
    } finally {
      setTogglingIds((prev) => {
        const next = new Set(prev)
        next.delete(server.id)
        return next
      })
    }
  }

  async function confirmDelete(server: McpServerView) {
    setActionError(null)
    try {
      await deleteMcpServer(server.id)
      setNotice(`已删除「${server.name}」`)
      await refresh()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '删除 MCP 服务失败')
    }
  }

  return (
    <section>
      {actionError ? (
        <Notice tone="error" onDismiss={() => setActionError(null)}>
          {actionError}
        </Notice>
      ) : null}
      {notice ? (
        <Notice tone="success" onDismiss={() => setNotice(null)}>
          {notice}
        </Notice>
      ) : null}

      {!canWrite ? (
        <Notice tone="info">当前账号仅具只读权限，只有管理员可新增、编辑、刷新或删停外部 MCP 服务。</Notice>
      ) : null}

      <Toolbar>
        <ToolbarSpacer />
        <ToolbarCount>共 {servers.length} 个服务</ToolbarCount>
        {canWrite ? (
          <Button onClick={openCreate}>
            <Plus className="size-4" aria-hidden="true" /> 新增 MCP 服务
          </Button>
        ) : null}
      </Toolbar>

      {loading ? (
        <TableSkeleton rows={3} columns={6} />
      ) : loadError ? (
        <ErrorState title="外部 MCP 服务加载失败" message={loadError} onRetry={() => void refresh()} />
      ) : servers.length === 0 ? (
        <EmptyState
          icon={Plug}
          title="尚未接入外部 MCP 服务"
          description="支持 Streamable HTTP 与旧版 SSE 服务；建议新增前先在弹窗里「测试连接并发现工具」验证可用性。"
        />
      ) : (
        <DataCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>服务</TableHead>
                <TableHead>传输 / 认证</TableHead>
                <TableHead>挂载车道</TableHead>
                <TableHead className="text-right">工具</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>上次测试</TableHead>
                <TableHead className={ACTIONS_HEAD_CLASS}>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {servers.map((server) => {
                const isRefreshing = refreshingIds.has(server.id)
                const isToggling = togglingIds.has(server.id)
                const menu: RowActionItem[] = [
                  { label: '编辑', onSelect: () => openEdit(server) },
                  {
                    label: server.enabled ? '停用' : '启用',
                    disabled: isToggling,
                    onSelect: () => void toggleEnabled(server, !server.enabled),
                  },
                  {
                    label: '删除',
                    destructive: true,
                    separatorBefore: true,
                    onSelect: () => setPendingDelete(server),
                  },
                ]
                return (
                  <TableRow key={server.id}>
                    <TableCell className="whitespace-normal">
                      <span className="font-medium text-ink">{server.name}</span>
                      <span className="block max-w-[300px] truncate font-mono text-[12px] text-mut" title={server.url}>
                        {server.url}
                      </span>
                      {server.tools.length > 0 ? (
                        <details className="mt-1.5 max-w-[420px]">
                          <summary className="cursor-pointer text-xs text-mut hover:text-ink">
                            查看工具清单（{server.tools.length}）
                          </summary>
                          <ul className="mt-1.5 grid gap-1 text-xs text-mut">
                            {server.tools.map((tool) => (
                              <li key={tool.name} className="flex flex-wrap items-baseline gap-x-2">
                                <code className="rounded-[5px] border border-line bg-soft px-1.5 py-0.5 font-mono text-[11.5px] text-ink">
                                  {tool.name}
                                </code>
                                {tool.description ? <span>{tool.description}</span> : null}
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      {TRANSPORT_LABELS[server.transport]}
                      <span className="block text-xs text-mut">
                        {server.authKind === 'bearer' ? `Bearer · ${server.authHint ?? '已配置'}` : '无认证'}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {server.lanes.map((lane) => (
                          <StatusBadge key={lane} dot={false}>
                            {LANE_LABELS[lane]}
                          </StatusBadge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {server.tools.length} 个
                      <span className="block text-xs text-faint">
                        {server.toolsRefreshedAt ? `刷新于 ${formatTime(server.toolsRefreshedAt)}` : '尚未刷新'}
                      </span>
                    </TableCell>
                    <TableCell>
                      <StatusBadge tone={server.enabled ? 'success' : 'neutral'}>
                        {server.enabled ? '已启用' : '已停用'}
                      </StatusBadge>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-0.5">
                        <TestStatusBadge
                          testing={isRefreshing}
                          result={server.lastTest ? (server.lastTest.ok ? 'ok' : 'failed') : null}
                          latencyMs={server.lastTest?.latencyMs ?? null}
                          error={server.lastTest?.error ?? null}
                          testedAt={server.lastTest?.checkedAt ?? null}
                        />
                        {server.lastTest?.checkedAt ? (
                          <span className="text-xs text-faint">{formatDateTime(server.lastTest.checkedAt)}</span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className={ACTIONS_CELL_CLASS}>
                      {canWrite ? (
                        <RowActions items={menu} label={`更多操作 · ${server.name}`}>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={isRefreshing}
                            onClick={() => void runRefresh(server)}
                          >
                            <RefreshCw
                              className={isRefreshing ? 'size-3.5 animate-spin' : 'size-3.5'}
                              aria-hidden="true"
                            />
                            {isRefreshing ? '刷新中…' : '刷新工具'}
                          </Button>
                        </RowActions>
                      ) : null}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </DataCard>
      )}
      <p className="mt-3 text-xs leading-relaxed text-faint">
        「刷新工具」会重新拉取该服务的工具清单；启用后可在「工具接口」页查看聚合 Schema。
      </p>

      <FormDialog
        open={form !== null}
        onOpenChange={(open) => {
          if (!open) closeForm()
        }}
        title={form?.id ? `编辑外部 MCP 服务「${form.name}」` : '新增外部 MCP 服务'}
        description="先测试连接确认工具清单无误后再保存；非本机回环地址使用 Bearer 认证时必须为 HTTPS。"
        onSubmit={submitForm}
        footer={
          <>
            <Button type="button" variant="outline" disabled={saving} onClick={closeForm}>
              取消
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </Button>
          </>
        }
      >
        {formError ? (
          <Notice tone="error" className="mb-3.5">
            {formError}
          </Notice>
        ) : null}
        {form ? (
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
              <Select
                value={form.authKind}
                onValueChange={(value) => setForm({ ...form, authKind: value as McpAuthKind })}
              >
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

            <Field
              label="挂载车道（至少选一项）"
              hint="决定这个服务的工具出现在哪些 Agent 车道里。"
              className="sm:col-span-2"
            >
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox
                    checked={form.lanes.includes('chat')}
                    onCheckedChange={(v) => toggleFormLane('chat', v === true)}
                  />
                  教师对话（方案规划与制作对话）
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox
                    checked={form.lanes.includes('section')}
                    onCheckedChange={(v) => toggleFormLane('section', v === true)}
                  />
                  逐节生产（单节 Agent）
                </label>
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
                <Button type="button" variant="outline" size="sm" disabled={probing} onClick={() => void runFormProbe()}>
                  {probing ? '探测中…' : '测试连接并发现工具'}
                </Button>
              </div>

              {probeResult ? (
                <div
                  className={
                    probeResult.ok
                      ? 'grid gap-2 rounded-[8px] bg-success-soft p-2.5 text-[12.5px] leading-relaxed text-success'
                      : 'grid gap-2 rounded-[8px] bg-danger-soft p-2.5 text-[12.5px] leading-relaxed text-destructive'
                  }
                  role="status"
                >
                  <div className="flex items-center gap-1.5 font-medium">
                    {probeResult.ok ? (
                      <>
                        <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                        <span>
                          连接成功（{probeResult.latencyMs}ms）· 发现{' '}
                          {probeResult.toolCount ?? probeResult.tools?.length ?? 0} 个工具
                          {probeResult.serverName ? ` · ${probeResult.serverName}` : ''}
                        </span>
                      </>
                    ) : (
                      <>
                        <XCircle className="size-4 shrink-0" aria-hidden="true" />
                        <span>连接失败：{probeResult.error ?? '未知错误'}</span>
                      </>
                    )}
                  </div>
                  {probeResult.ok && probeResult.tools && probeResult.tools.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {probeResult.tools.map((tool) => (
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
        ) : null}
      </FormDialog>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title={`删除 MCP 服务「${pendingDelete?.name}」？`}
        description="删除后该服务关联的全部外部工具将立即从对话与逐节生产车道移除，且无法恢复。"
        confirmLabel="删除"
        destructive
        onConfirm={() => {
          if (pendingDelete) void confirmDelete(pendingDelete)
          setPendingDelete(null)
        }}
      />
    </section>
  )
}
