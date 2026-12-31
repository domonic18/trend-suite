'use client'

import { useEffect, useMemo, useState } from 'react'
import type { ApiTokenCreatedView, ApiTokenListResponse, ApiTokenView } from '@trend-suite/contracts'
import { formatDateTime } from '@/features/lib/format'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { KeyRound, Plus, ShieldAlert } from 'lucide-react'
import { createApiToken, listApiTokens, revokeApiToken } from '../api'
import { CodeBlock, CopyButton, Disclosure } from '@/components/kit/code-block'
import { DataCard } from '@/components/kit/data-card'
import { DataTable, type DataColumn } from '@/components/kit/data-table'
import { EmptyState, ErrorState, Notice } from '@/components/kit/feedback'
import { ConfirmDialog, FormDialog } from '@/components/kit/form-dialog'
import { RowActions } from '@/components/kit/row-actions'
import { StatusBadge, type StatusTone } from '@/components/kit/status-badge'
import { SegmentedControl, Toolbar, ToolbarCount, ToolbarSpacer } from '@/components/kit/toolbar'
import { Button } from '@/components/ui/button'
import { CreateTokenDialog, type CreateTokenInput } from './CreateTokenDialog'

type SnippetTarget = 'claude' | 'cursor'

const SNIPPET_TARGETS: readonly { value: SnippetTarget; label: string }[] = [
  { value: 'claude', label: 'Claude Code' },
  { value: 'cursor', label: 'Cursor' },
]

function formatTokenDateTime(iso: string | null, emptyText: string): string {
  if (!iso) return emptyText
  return formatDateTime(iso)
}

function tokenStatusMeta(token: ApiTokenView): { label: string; tone: StatusTone } {
  if (token.revokedAt) return { label: '已吊销', tone: 'danger' }
  if (!token.active) return { label: '已过期', tone: 'neutral' }
  return { label: '生效中', tone: 'success' }
}

export function buildClientSnippet(endpointUrl: string, target: SnippetTarget, tokenPlaceholder: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        'trend-suite': {
          ...(target === 'claude' ? { type: 'http' } : {}),
          url: endpointUrl,
          headers: {
            Authorization: `Bearer ${tokenPlaceholder}`,
          },
        },
      },
    },
    null,
    2,
  )
}

/** 对外 MCP 端点说明：地址 + 客户端配置片段 + 暴露的工具清单。 */
function EndpointCard({ data, origin }: { data: ApiTokenListResponse; origin: string }) {
  const [snippetTarget, setSnippetTarget] = useState<SnippetTarget>('claude')
  const endpointPath = data.endpointPath
  const endpointUrl = origin ? `${origin}${endpointPath}` : endpointPath
  const snippet = useMemo(
    () => buildClientSnippet(endpointUrl, snippetTarget, '<替换为你的_API_令牌>'),
    [endpointUrl, snippetTarget],
  )
  const readTools = data.tools.filter((tool) => tool.scope === 'read')
  const writeTools = data.tools.filter((tool) => tool.scope === 'read_write')

  return (
    <DataCard className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[15px] font-semibold text-ink">对外 MCP 端点</h3>
          <p className="mt-1 text-[12.5px] leading-relaxed text-mut">
            无状态 Streamable HTTP（JSON），支持 Claude Code、Cursor 等客户端以 Bearer 令牌接入。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge dot={false}>POST {endpointPath}</StatusBadge>
          <StatusBadge dot={false}>MCP 2025-06-18 / 2025-03-26</StatusBadge>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-soft px-3 py-2">
        <code className="font-mono text-[12.5px] break-all text-ink">{endpointUrl}</code>
        <CopyButton text={endpointUrl} label="复制地址" variant="outline" />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          options={SNIPPET_TARGETS}
          value={snippetTarget}
          onChange={setSnippetTarget}
          ariaLabel="配置模板的客户端"
        />
        <CopyButton text={snippet} label="复制 JSON 配置" copiedLabel="已复制配置" variant="outline" />
      </div>
      <CodeBlock className="mt-2">{snippet}</CodeBlock>

      <Disclosure
        className="mt-3"
        trigger={
          <span className="text-xs font-normal text-mut">
            查看对外暴露的工具清单（共 {data.tools.length} 个：只读 {readTools.length} · 受控写入 {writeTools.length}）
          </span>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <h4 className="text-xs font-semibold text-ink">只读查询（read / read_write 可用）</h4>
            <ul className="mt-2 grid gap-1.5 text-xs text-mut">
              {readTools.map((tool) => (
                <li key={tool.name} className="flex flex-wrap items-baseline gap-x-2">
                  <code className="rounded-[5px] border border-line bg-soft px-1.5 py-0.5 font-mono text-[11.5px] text-ink">
                    {tool.name}
                  </code>
                  <span>
                    <strong className="font-medium text-ink">{tool.title}</strong> · {tool.description}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="text-xs font-semibold text-ink">受控写入（仅 read_write 令牌可用）</h4>
            <ul className="mt-2 grid gap-1.5 text-xs text-mut">
              {writeTools.map((tool) => (
                <li key={tool.name} className="flex flex-wrap items-baseline gap-x-2">
                  <code className="rounded-[5px] border border-line bg-soft px-1.5 py-0.5 font-mono text-[11.5px] text-ink">
                    {tool.name}
                  </code>
                  <span>
                    <strong className="font-medium text-ink">{tool.title}</strong> · {tool.description}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Disclosure>
    </DataCard>
  )
}

/**
 * MCP 服务 · 对外提供（运营台需求 C4–C5）：端点说明与配置片段 + API 访问令牌表。
 */
export function OutboundMcpPanel({ canWrite }: { canWrite: boolean }) {
  const resource = useAsyncResource(listApiTokens, [], { errorMessage: '加载对外 MCP 服务与令牌失败' })
  const action = usePendingAction()
  const [notice, setNotice] = useState<string | null>(null)
  const [origin, setOrigin] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [createdReveal, setCreatedReveal] = useState<ApiTokenCreatedView | null>(null)
  const [pendingRevoke, setPendingRevoke] = useState<ApiTokenView | null>(null)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  const data = resource.data
  const submitting = action.isPending('create')
  const endpointUrl = origin ? `${origin}${data?.endpointPath ?? '/v1/mcp'}` : (data?.endpointPath ?? '/v1/mcp')

  /** 提交新建令牌：成功返回 null，失败返回要展示在弹窗里的文案。 */
  async function submitCreate(input: CreateTokenInput): Promise<string | null> {
    let failure: string | null = null
    const ok = await action.run(
      'create',
      async () => {
        setCreatedReveal(await createApiToken(input))
      },
      {
        errorMessage: '创建 API 令牌失败',
        onError: (message) => {
          failure = message
        },
      },
    )
    if (!ok) return failure ?? '创建 API 令牌失败'
    setCreateOpen(false)
    resource.reload()
    return null
  }

  function confirmRevoke(token: ApiTokenView) {
    void action.run(
      `revoke:${token.id}`,
      async () => {
        await revokeApiToken(token.id)
        setNotice(`已吊销令牌「${token.name}」`)
        resource.reload()
      },
      { errorMessage: '吊销令牌失败' },
    )
  }

  const columns: DataColumn<ApiTokenView>[] = [
    {
      key: 'token',
      header: '令牌',
      className: 'whitespace-normal',
      cell: (token) => (
        <>
          <span className="font-medium text-ink">{token.name}</span>
          <span className="block font-mono text-[12px] text-mut">{token.prefix}…</span>
          {token.description ? (
            <span className="mt-0.5 block max-w-[260px] text-xs text-mut">{token.description}</span>
          ) : null}
        </>
      ),
    },
    {
      key: 'scope',
      header: '权限范围',
      cell: (token) => <StatusBadge dot={false}>{token.scope === 'read_write' ? '读写' : '只读'}</StatusBadge>,
    },
    { key: 'owner', header: '签发人', cell: (token) => token.ownerName },
    {
      key: 'createdAt',
      header: '创建时间',
      className: 'text-mut',
      cell: (token) => formatTokenDateTime(token.createdAt, '—'),
    },
    {
      key: 'lastUsedAt',
      header: '最近使用',
      className: 'text-mut',
      cell: (token) => formatTokenDateTime(token.lastUsedAt, '尚未使用'),
    },
    {
      key: 'expiresAt',
      header: '有效期',
      className: 'text-mut',
      cell: (token) => formatTokenDateTime(token.expiresAt, '永不过期'),
    },
    {
      key: 'status',
      header: '状态',
      cell: (token) => <StatusBadge tone={tokenStatusMeta(token).tone}>{tokenStatusMeta(token).label}</StatusBadge>,
    },
  ]

  return (
    <div className="grid gap-6">
      {resource.error && !resource.data ? (
        <ErrorState title="对外 MCP 服务加载失败" message={resource.error} onRetry={resource.reload} />
      ) : null}
      {resource.error && resource.data ? (
        <Notice tone="error" onDismiss={resource.clearError}>
          刷新失败：{resource.error}
        </Notice>
      ) : null}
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

      {data ? (
        <>
          <EndpointCard data={data} origin={origin} />

          <section>
            <Toolbar>
              <ToolbarSpacer />
              <ToolbarCount>共 {data.items.length} 个令牌</ToolbarCount>
              {canWrite ? (
                <Button onClick={() => setCreateOpen(true)}>
                  <Plus className="size-4" aria-hidden="true" /> 新建令牌
                </Button>
              ) : null}
            </Toolbar>

            <Notice tone="info">
              <b>安全提示：</b>服务端仅存令牌 SHA-256 哈希，明文只在签发瞬间展示一次；如怀疑泄露请立即吊销，吊销后请求立刻返回 401。
            </Notice>

            <DataTable
              rows={data.items}
              columns={columns}
              getRowKey={(token) => token.id}
              loading={resource.loading}
              empty={
                <EmptyState
                  icon={KeyRound}
                  title="还没有 API 访问令牌"
                  description="创建令牌后即可在外部 AI 客户端连接本实例的 MCP 服务。"
                />
              }
              actions={
                canWrite
                  ? (token) => (
                      <RowActions
                        label={`更多操作 · ${token.name}`}
                        items={
                          token.revokedAt
                            ? []
                            : [{ label: '吊销', destructive: true, onSelect: () => setPendingRevoke(token) }]
                        }
                      />
                    )
                  : undefined
              }
            />
          </section>
        </>
      ) : null}

      <CreateTokenDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        submitting={submitting}
        onSubmit={submitCreate}
      />

      <FormDialog
        open={createdReveal !== null}
        onOpenChange={(open) => {
          if (!open) setCreatedReveal(null)
        }}
        title="令牌已生成（仅展示一次）"
        description="关闭此窗口后服务端不会再次显示明文；请立即复制并填入外部客户端。"
        footer={
          <Button type="button" onClick={() => setCreatedReveal(null)}>
            我已保存
          </Button>
        }
      >
        {createdReveal ? (
          <div className="grid gap-3">
            <Notice tone="info" className="mb-0">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                权限：{createdReveal.token.scope === 'read_write' ? '读写（read_write）' : '只读（read）'} · 名称：
                {createdReveal.token.name}
              </span>
            </Notice>

            <div className="rounded-[8px] border border-line bg-soft p-3 font-mono text-[12.5px] break-all text-ink select-all">
              <code data-testid="created-raw-token">{createdReveal.rawToken}</code>
            </div>

            <div className="flex flex-wrap gap-2">
              <CopyButton
                text={createdReveal.rawToken}
                label="复制明文令牌"
                copiedLabel="已复制令牌"
                variant="outline"
              />
              <CopyButton
                text={buildClientSnippet(endpointUrl, 'claude', createdReveal.rawToken)}
                label="复制带令牌的 Claude Code 配置"
                copiedLabel="已复制配置"
                variant="outline"
              />
            </div>
          </div>
        ) : null}
      </FormDialog>

      <ConfirmDialog
        open={pendingRevoke !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRevoke(null)
        }}
        title={`吊销令牌「${pendingRevoke?.name}」？`}
        description="吊销后使用该令牌的外部 MCP 客户端将立即收到 401 未认证错误，且操作不可撤销。"
        confirmLabel="确认吊销"
        destructive
        onConfirm={() => {
          if (pendingRevoke) confirmRevoke(pendingRevoke)
          setPendingRevoke(null)
        }}
      />
    </div>
  )
}
