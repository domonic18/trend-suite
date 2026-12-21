'use client'

import { useCallback, useEffect, useState } from 'react'
import type {
  McpAuthKind,
  McpLane,
  McpServerView,
  McpTestResultView,
  McpTransport,
} from '@trend-suite/contracts'
import { formatDateTime } from '@/features/lib/format'
import { CheckCircle2, Plug, Plus, RefreshCw, Trash2, XCircle } from 'lucide-react'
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
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'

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

function formatTime(iso: string | null): string {
  if (!iso) return '尚未刷新'
  return formatDateTime(iso)
}

export function McpServersPanel({ canWrite }: { canWrite: boolean }) {
  const [servers, setServers] = useState<McpServerView[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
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
      setError(null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '加载外部 MCP 服务列表失败')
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
    setNotice(null)
    setForm(emptyForm())
  }

  function openEdit(server: McpServerView) {
    setFormError(null)
    setProbeResult(null)
    setNotice(null)
    setForm(formFromServer(server))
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
    if (form.lanes.length === 0) {
      setFormError('请至少勾选一个挂载车道')
      return
    }
    setFormError(null)
    setError(null)
    setNotice(null)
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
    setError(null)
    setNotice(null)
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
      setError(err instanceof ApiError ? err.message : '刷新工具清单失败')
    } finally {
      setRefreshingIds((prev) => {
        const next = new Set(prev)
        next.delete(server.id)
        return next
      })
    }
  }

  async function toggleEnabled(server: McpServerView, enabled: boolean) {
    setError(null)
    setNotice(null)
    setTogglingIds((prev) => new Set(prev).add(server.id))
    try {
      await updateMcpServer(server.id, {
        revision: server.revision,
        enabled,
      })
      setNotice(enabled ? `已启用「${server.name}」` : `已停用「${server.name}」`)
      await refresh()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '切换启用状态失败')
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
    setError(null)
    setNotice(null)
    try {
      await deleteMcpServer(server.id)
      setNotice(`已删除「${server.name}」`)
      await refresh()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '删除 MCP 服务失败')
    }
  }

  return (
    <section>
      <div className="settings-heading">
        <div>
          <h3>外部 MCP 服务</h3>
          <p className="bind-sub mt-1 mb-0">
            接入第三方 MCP 服务并按车道挂载给 Agent；启用后可在「工具接口」页查看聚合 Schema。
          </p>
        </div>
        {canWrite ? (
          <Button size="sm" onClick={openCreate}>
            <Plus className="size-4" aria-hidden="true" /> 新增 MCP 服务
          </Button>
        ) : null}
      </div>

      {!canWrite ? (
        <div className="bind-rule">
          <span>当前账号仅具只读权限，只有管理员可新增、编辑、刷新或删停外部 MCP 服务。</span>
        </div>
      ) : null}

      {error ? (
        <Alert variant="destructive" className="mb-3.5">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {notice ? (
        <Alert className="mb-3.5 border-transparent bg-success-soft text-success">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}

      {loading ? (
        <div className="grid gap-3">
          <Skeleton className="h-[104px] w-full rounded-xl" />
          <Skeleton className="h-[104px] w-full rounded-xl" />
        </div>
      ) : servers.length === 0 ? (
        <div className="settings-empty">
          <Plug className="mx-auto size-8 text-pri" strokeWidth={1.3} aria-hidden="true" />
          <h4>尚未接入外部 MCP 服务</h4>
          <p className="mt-1 text-xs">
            支持 Streamable HTTP 与旧版 SSE 服务；建议新增前先点击「测试连接并发现工具」验证可用性。
          </p>
        </div>
      ) : (
        servers.map((server) => {
          const isRefreshing = refreshingIds.has(server.id)
          const isToggling = togglingIds.has(server.id)
          return (
            <article className="settings-row mcp-server-card" key={server.id}>
              <div className="row-info">
                <div className="row-name">
                  <h4>{server.name}</h4>
                  <Badge variant={server.enabled ? 'secondary' : 'outline'}>
                    {server.enabled ? '已启用' : '已停用'}
                  </Badge>
                  <Badge variant="outline">{TRANSPORT_LABELS[server.transport]}</Badge>
                  <Badge variant="outline">
                    {server.authKind === 'bearer'
                      ? `Bearer · ${server.authHint ?? '已配置'}`
                      : '无认证'}
                  </Badge>
                  {server.lanes.map((lane) => (
                    <Badge key={lane} variant="secondary">
                      {LANE_LABELS[lane]}
                    </Badge>
                  ))}
                </div>
                <div className="row-meta">
                  <code>{server.url}</code>
                  <span>已发现 {server.tools.length} 个工具</span>
                  <span>刷新于 {formatTime(server.toolsRefreshedAt)}</span>
                </div>
                {server.tools.length > 0 ? (
                  <details className="mcp-tools-preview">
                    <summary>查看工具清单（{server.tools.length}）</summary>
                    <ul className="mcp-tools-list">
                      {server.tools.map((tool) => (
                        <li key={tool.name}>
                          <code>{tool.name}</code>
                          {tool.description ? <span>{tool.description}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>

              <div className="row-controls">
                <TestStatusBadge
                  testing={isRefreshing}
                  result={server.lastTest ? (server.lastTest.ok ? 'ok' : 'failed') : null}
                  latencyMs={server.lastTest?.latencyMs ?? null}
                  error={server.lastTest?.error ?? null}
                  testedAt={server.lastTest?.checkedAt ?? null}
                />
                {canWrite ? (
                  <>
                    <div className="flex items-center gap-1.5 px-1">
                      <Switch
                        checked={server.enabled}
                        disabled={isToggling}
                        aria-label={`启用或停用 ${server.name}`}
                        onCheckedChange={(checked) => void toggleEnabled(server, checked)}
                      />
                    </div>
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
                    <Button variant="outline" size="sm" onClick={() => openEdit(server)}>
                      编辑
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-destructive hover:text-destructive"
                      aria-label={`删除 ${server.name}`}
                      onClick={() => setPendingDelete(server)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </>
                ) : null}
              </div>
            </article>
          )
        })
      )}

      <Dialog
        open={form !== null}
        onOpenChange={(open) => {
          if (!open && !saving) {
            setForm(null)
            setFormError(null)
            setProbeResult(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>{form?.id ? '编辑外部 MCP 服务' : '新增外部 MCP 服务'}</DialogTitle>
            <DialogDescription>
              先测试连接确认工具清单无误后再保存；非本机回环地址使用 Bearer 认证时必须为 HTTPS。
            </DialogDescription>
          </DialogHeader>

          {form ? (
            <form
              className="grid gap-3.5"
              onSubmit={(event) => {
                void submitForm(event)
              }}
            >
              {formError ? (
                <Alert variant="destructive">
                  <AlertDescription>{formError}</AlertDescription>
                </Alert>
              ) : null}

              <div className="grid gap-1.5">
                <Label htmlFor="mcp-name">服务名称</Label>
                <Input
                  id="mcp-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="如：研报检索服务"
                  required
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="mcp-transport">传输协议</Label>
                  <Select
                    value={form.transport}
                    onValueChange={(value) =>
                      setForm({ ...form, transport: value as McpTransport })
                    }
                  >
                    <SelectTrigger id="mcp-transport">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="streamable_http">Streamable HTTP（推荐）</SelectItem>
                      <SelectItem value="sse">旧版 SSE</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid gap-1.5">
                  <Label htmlFor="mcp-auth-kind">认证方式</Label>
                  <Select
                    value={form.authKind}
                    onValueChange={(value) =>
                      setForm({ ...form, authKind: value as McpAuthKind })
                    }
                  >
                    <SelectTrigger id="mcp-auth-kind">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">无认证</SelectItem>
                      <SelectItem value="bearer">Bearer 令牌</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="mcp-url">服务地址</Label>
                <Input
                  id="mcp-url"
                  value={form.url}
                  onChange={(e) => setForm({ ...form, url: e.target.value })}
                  placeholder="https://mcp.example.com/mcp 或 http://127.0.0.1:9000/mcp"
                  required
                />
              </div>

              {form.authKind === 'bearer' ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="mcp-secret">Bearer 令牌</Label>
                  <Input
                    id="mcp-secret"
                    type="password"
                    autoComplete="new-password"
                    value={form.authSecret}
                    onChange={(e) => setForm({ ...form, authSecret: e.target.value })}
                    placeholder={
                      form.id && form.hasSecret
                        ? `留空则沿用已保存令牌（${form.authHint ?? '已配置'}）`
                        : '输入远端服务签发的 Bearer 令牌'
                    }
                    required={!form.id || !form.hasSecret}
                  />
                </div>
              ) : null}

              <div className="grid gap-2">
                <Label>挂载车道（至少选一项）</Label>
                <div className="flex flex-wrap gap-4">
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
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox
                  checked={form.enabled}
                  onCheckedChange={(v) => setForm({ ...form, enabled: v === true })}
                />
                保存后立即启用
              </label>

              <div className="mcp-probe-box">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-mut">仅做连通性与工具列表探测，不会落库</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={probing}
                    onClick={() => void runFormProbe()}
                  >
                    {probing ? '探测中…' : '测试连接并发现工具'}
                  </Button>
                </div>

                {probeResult ? (
                  <div
                    className={
                      probeResult.ok ? 'mcp-probe-result ok' : 'mcp-probe-result err'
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
                      <div className="mcp-probe-tools">
                        {probeResult.tools.map((tool) => (
                          <code key={tool.name}>{tool.name}</code>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => {
                    setForm(null)
                    setFormError(null)
                    setProbeResult(null)
                  }}
                >
                  取消
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? '保存中…' : '保存'}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除 MCP 服务「{pendingDelete?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后该服务关联的全部外部工具将立即从对话与逐节生产车道移除，且无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingDelete) void confirmDelete(pendingDelete)
                setPendingDelete(null)
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
