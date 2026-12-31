'use client'

import { useState } from 'react'
import type { McpLane, McpServerView, McpTestResultView, McpTransport } from '@trend-suite/contracts'
import { formatDateTime, formatTime } from '@/features/lib/format'
import { Plug, Plus, RefreshCw } from 'lucide-react'
import { TestStatusBadge } from '@/features/lib/TestStatusBadge'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePendingAction } from '@/features/lib/usePendingAction'
import {
  createMcpServer,
  deleteMcpServer,
  listMcpServers,
  refreshMcpServer,
  testMcpServer,
  updateMcpServer,
} from '../api'
import {
  connectionChanged,
  emptyServerForm,
  serverFormFrom,
  validateServerForm,
  type ServerFormState,
} from '../server-form'
import { McpServerForm } from './McpServerForm'
import { Disclosure } from '@/components/kit/code-block'
import { DataTable, type DataColumn } from '@/components/kit/data-table'
import { EmptyState, Notice } from '@/components/kit/feedback'
import { ConfirmDialog, FormDialog } from '@/components/kit/form-dialog'
import { RowActions, type RowActionItem } from '@/components/kit/row-actions'
import { StatusBadge } from '@/components/kit/status-badge'
import { Toolbar, ToolbarCount, ToolbarSpacer } from '@/components/kit/toolbar'
import { Button } from '@/components/ui/button'

const TRANSPORT_LABELS: Record<McpTransport, string> = {
  streamable_http: 'Streamable HTTP',
  sse: '旧版 SSE',
}

const LANE_LABELS: Record<McpLane, string> = {
  chat: '教师对话',
  section: '逐节生产',
}

/**
 * MCP 服务 · 接入第三方（运营台需求 C1–C3）：服务表 + 与运营配置同一套弹窗骨架。
 */
export function McpServersPanel({ canWrite }: { canWrite: boolean }) {
  const resource = useAsyncResource(listMcpServers, [], { errorMessage: '加载外部 MCP 服务列表失败' })
  const action = usePendingAction()
  const [notice, setNotice] = useState<string | null>(null)
  const [form, setForm] = useState<ServerFormState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [probeResult, setProbeResult] = useState<McpTestResultView | null>(null)
  const [pendingDelete, setPendingDelete] = useState<McpServerView | null>(null)

  const servers = resource.data ?? []
  const saving = action.isPending('save')
  const probing = action.isPending('probe')

  function openCreate() {
    setFormError(null)
    setProbeResult(null)
    setForm(emptyServerForm())
  }

  function openEdit(server: McpServerView) {
    setFormError(null)
    setProbeResult(null)
    setForm(serverFormFrom(server))
  }

  function closeForm() {
    if (saving) return
    setForm(null)
    setFormError(null)
    setProbeResult(null)
  }

  function runFormProbe() {
    if (!form) return
    setFormError(null)
    setProbeResult(null)
    if (!form.url.trim()) {
      setFormError('请先填写服务地址再测试连接')
      return
    }
    void action.run(
      'probe',
      async () => {
        setProbeResult(
          await testMcpServer({
            ...(form.id ? { serverId: form.id } : {}),
            transport: form.transport,
            url: form.url.trim(),
            authKind: form.authKind,
            authSecret: form.authKind === 'bearer' ? form.authSecret : '',
          }),
        )
      },
      { errorMessage: '连通性探测失败', onError: setFormError },
    )
  }

  async function submitForm(event: React.FormEvent) {
    event.preventDefault()
    if (!form) return
    const problem = validateServerForm(form)
    if (problem) {
      setFormError(problem)
      return
    }
    setFormError(null)
    const trimmedUrl = form.url.trim()
    const ok = await action.run(
      'save',
      async () => {
        let saved: McpServerView
        if (form.id && form.revision !== null) {
          const trimmedSecret = form.authSecret.trim()
          saved = await updateMcpServer(form.id, {
            revision: form.revision,
            name: form.name.trim(),
            transport: form.transport,
            url: trimmedUrl,
            authKind: form.authKind,
            ...(form.authKind === 'bearer' && trimmedSecret.length > 0 ? { authSecret: trimmedSecret } : {}),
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

        if (saved.enabled && connectionChanged(form)) {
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
      },
      { errorMessage: '保存失败', onError: setFormError },
    )
    if (ok) {
      setForm(null)
      setProbeResult(null)
      resource.reload()
    }
  }

  function runRefresh(server: McpServerView) {
    void action.run(
      `refresh:${server.id}`,
      async () => {
        const updated = await refreshMcpServer(server.id)
        setNotice(
          updated.lastTest?.ok
            ? `「${updated.name}」已刷新，共发现 ${updated.tools.length} 个工具`
            : `「${updated.name}」刷新失败：${updated.lastTest?.error ?? '连接异常'}`,
        )
        resource.reload()
      },
      { errorMessage: '刷新工具清单失败' },
    )
  }

  function toggleEnabled(server: McpServerView, enabled: boolean) {
    void action.run(
      `toggle:${server.id}`,
      async () => {
        await updateMcpServer(server.id, { revision: server.revision, enabled })
        setNotice(enabled ? `已启用「${server.name}」` : `已停用「${server.name}」，其工具不再挂给任何车道`)
      },
      { errorMessage: '切换启用状态失败' },
    ).then(() => resource.reload())
  }

  function confirmDelete(server: McpServerView) {
    void action.run(
      `delete:${server.id}`,
      async () => {
        await deleteMcpServer(server.id)
        setNotice(`已删除「${server.name}」`)
        resource.reload()
      },
      { errorMessage: '删除 MCP 服务失败' },
    )
  }

  const columns: DataColumn<McpServerView>[] = [
    {
      key: 'server',
      header: '服务',
      className: 'whitespace-normal',
      cell: (server) => (
        <>
          <span className="font-medium text-ink">{server.name}</span>
          <span className="block max-w-[300px] truncate font-mono text-[12px] text-mut" title={server.url}>
            {server.url}
          </span>
          {server.tools.length > 0 ? (
            <Disclosure
              className="mt-1.5 max-w-[420px]"
              trigger={<span className="text-xs font-normal text-mut">查看工具清单（{server.tools.length}）</span>}
            >
              <ul className="grid gap-1 text-xs text-mut">
                {server.tools.map((tool) => (
                  <li key={tool.name} className="flex flex-wrap items-baseline gap-x-2">
                    <code className="rounded-[5px] border border-line bg-soft px-1.5 py-0.5 font-mono text-[11.5px] text-ink">
                      {tool.name}
                    </code>
                    {tool.description ? <span>{tool.description}</span> : null}
                  </li>
                ))}
              </ul>
            </Disclosure>
          ) : null}
        </>
      ),
    },
    {
      key: 'transport',
      header: '传输 / 认证',
      cell: (server) => (
        <>
          {TRANSPORT_LABELS[server.transport]}
          <span className="block text-xs text-mut">
            {server.authKind === 'bearer' ? `Bearer · ${server.authHint ?? '已配置'}` : '无认证'}
          </span>
        </>
      ),
    },
    {
      key: 'lanes',
      header: '挂载车道',
      cell: (server) => (
        <div className="flex flex-wrap gap-1">
          {server.lanes.map((lane) => (
            <StatusBadge key={lane} dot={false}>
              {LANE_LABELS[lane]}
            </StatusBadge>
          ))}
        </div>
      ),
    },
    {
      key: 'tools',
      header: '工具',
      align: 'right',
      className: 'tabular-nums',
      cell: (server) => (
        <>
          {server.tools.length} 个
          <span className="block text-xs text-faint">
            {server.toolsRefreshedAt ? `刷新于 ${formatTime(server.toolsRefreshedAt)}` : '尚未刷新'}
          </span>
        </>
      ),
    },
    {
      key: 'status',
      header: '状态',
      cell: (server) => (
        <StatusBadge tone={server.enabled ? 'success' : 'neutral'}>{server.enabled ? '已启用' : '已停用'}</StatusBadge>
      ),
    },
    {
      key: 'lastTest',
      header: '上次测试',
      cell: (server) => (
        <div className="flex flex-col items-start gap-0.5">
          <TestStatusBadge
            testing={action.isPending(`refresh:${server.id}`)}
            result={server.lastTest ? (server.lastTest.ok ? 'ok' : 'failed') : null}
            latencyMs={server.lastTest?.latencyMs ?? null}
            error={server.lastTest?.error ?? null}
            testedAt={server.lastTest?.checkedAt ?? null}
          />
          {server.lastTest?.checkedAt ? (
            <span className="text-xs text-faint">{formatDateTime(server.lastTest.checkedAt)}</span>
          ) : null}
        </div>
      ),
    },
  ]

  return (
    <section>
      {action.error ? (
        <Notice tone="error" onDismiss={action.clearError}>
          {action.error}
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

      {resource.error && resource.data ? (
        <Notice tone="error" onDismiss={resource.clearError}>
          刷新失败：{resource.error}
        </Notice>
      ) : null}

      <DataTable
        rows={servers}
        columns={columns}
        getRowKey={(server) => server.id}
        loading={resource.loading}
        error={resource.data ? null : resource.error}
        onRetry={resource.reload}
        empty={
          <EmptyState
            icon={Plug}
            title="尚未接入外部 MCP 服务"
            description="支持 Streamable HTTP 与旧版 SSE 服务；建议新增前先在弹窗里「测试连接并发现工具」验证可用性。"
          />
        }
        actions={
          canWrite
            ? (server) => {
                const menu: RowActionItem[] = [
                  { label: '编辑', onSelect: () => openEdit(server) },
                  {
                    label: server.enabled ? '停用' : '启用',
                    disabled: action.isPending(`toggle:${server.id}`),
                    onSelect: () => toggleEnabled(server, !server.enabled),
                  },
                  {
                    label: '删除',
                    destructive: true,
                    separatorBefore: true,
                    onSelect: () => setPendingDelete(server),
                  },
                ]
                const isRefreshing = action.isPending(`refresh:${server.id}`)
                return (
                  <RowActions items={menu} label={`更多操作 · ${server.name}`}>
                    <Button variant="outline" size="sm" disabled={isRefreshing} onClick={() => runRefresh(server)}>
                      <RefreshCw className={isRefreshing ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden="true" />
                      {isRefreshing ? '刷新中…' : '刷新工具'}
                    </Button>
                  </RowActions>
                )
              }
            : undefined
        }
      />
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
          <McpServerForm form={form} setForm={setForm} probe={{ pending: probing, result: probeResult, onProbe: runFormProbe }} />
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
          if (pendingDelete) confirmDelete(pendingDelete)
          setPendingDelete(null)
        }}
      />
    </section>
  )
}
