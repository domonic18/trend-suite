'use client'

import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import type {
  ApiTokenCreatedView,
  ApiTokenListResponse,
  ApiTokenScope,
  ApiTokenView,
} from '@trend-suite/contracts'
import { formatDateTime } from '@/features/lib/format'
import { useCopy } from '@/features/lib/useCopy'
import { Check, Copy, KeyRound, Plus, ShieldAlert } from 'lucide-react'
import { ApiError } from '@/features/lib/http'
import { createApiToken, listApiTokens, revokeApiToken } from '../api'
import { ACTIONS_CELL_CLASS, ACTIONS_HEAD_CLASS, DataCard, TableSkeleton } from '@/components/ops/data-card'
import { EmptyState, ErrorState, Notice } from '@/components/ops/feedback'
import { Field, FieldGrid } from '@/components/ops/field'
import { ConfirmDialog, FormDialog } from '@/components/ops/form-dialog'
import { RowActions, type RowActionItem } from '@/components/ops/row-actions'
import { StatusBadge, type StatusTone } from '@/components/ops/status-badge'
import { SegmentedControl, Toolbar, ToolbarCount, ToolbarSpacer } from '@/components/ops/toolbar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

type SnippetTarget = 'claude' | 'cursor'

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

function formatTokenDateTime(iso: string | null, emptyText: string): string {
  if (!iso) return emptyText
  return formatDateTime(iso)
}

function tokenStatusMeta(token: ApiTokenView): { label: string; tone: StatusTone } {
  if (token.revokedAt) return { label: '已吊销', tone: 'danger' }
  if (!token.active) return { label: '已过期', tone: 'neutral' }
  return { label: '生效中', tone: 'success' }
}

function buildClientSnippet(endpointUrl: string, target: SnippetTarget, tokenPlaceholder: string): string {
  if (target === 'claude') {
    return JSON.stringify(
      {
        mcpServers: {
          'trend-suite': {
            type: 'http',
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
  return JSON.stringify(
    {
      mcpServers: {
        'trend-suite': {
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

/**
 * MCP 服务 · 对外提供（运营台需求 C4–C5）：端点说明与配置片段 + API 访问令牌表。
 */
export function OutboundMcpPanel({ canWrite }: { canWrite: boolean }) {
  const id = useId()
  const [data, setData] = useState<ApiTokenListResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [origin, setOrigin] = useState('')
  const [snippetTarget, setSnippetTarget] = useState<SnippetTarget>('claude')
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<CreateTokenForm>(EMPTY_TOKEN_FORM)
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [createdReveal, setCreatedReveal] = useState<ApiTokenCreatedView | null>(null)
  const [pendingRevoke, setPendingRevoke] = useState<ApiTokenView | null>(null)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  const refresh = useCallback(async () => {
    try {
      setData(await listApiTokens())
      setLoadError(null)
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : '加载对外 MCP 服务与令牌失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const endpointPath = data?.endpointPath ?? '/v1/mcp'
  const endpointUrl = origin ? `${origin}${endpointPath}` : endpointPath

  const snippet = useMemo(
    () => buildClientSnippet(endpointUrl, snippetTarget, '<替换为你的_API_令牌>'),
    [endpointUrl, snippetTarget],
  )

  const readTools = useMemo(
    () => (data?.tools ?? []).filter((tool) => tool.scope === 'read'),
    [data],
  )
  const writeTools = useMemo(
    () => (data?.tools ?? []).filter((tool) => tool.scope === 'read_write'),
    [data],
  )

  const { copied: copiedKey, copy } = useCopy(1800)

  async function handleCopy(key: string, value: string) {
    const ok = await copy(key, value)
    if (!ok) setActionError('复制到剪贴板失败，请手动选中复制')
  }

  async function submitCreate(event: React.FormEvent) {
    event.preventDefault()
    if (form.name.trim() === '') {
      setFormError('请填写令牌名称')
      return
    }
    setFormError(null)
    setSubmitting(true)
    try {
      const expiresInDays =
        form.expiresInDays === 'never' ? null : Number.parseInt(form.expiresInDays, 10)
      const created = await createApiToken({
        name: form.name.trim(),
        description: form.description.trim(),
        scope: form.scope,
        expiresInDays: Number.isFinite(expiresInDays) ? expiresInDays : null,
      })
      setCreateOpen(false)
      setForm(EMPTY_TOKEN_FORM)
      setCreatedReveal(created)
      await refresh()
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : '创建 API 令牌失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function confirmRevoke(token: ApiTokenView) {
    setActionError(null)
    try {
      await revokeApiToken(token.id)
      setNotice(`已吊销令牌「${token.name}」`)
      await refresh()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '吊销令牌失败')
    }
  }

  if (loading) return <TableSkeleton rows={4} columns={6} />

  return (
    <div className="grid gap-6">
      {loadError ? (
        <ErrorState title="对外 MCP 服务加载失败" message={loadError} onRetry={() => void refresh()} />
      ) : null}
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

      {loadError ? null : (
        <>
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
              <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy('endpoint', endpointUrl)}>
                {copiedKey === 'endpoint' ? (
                  <>
                    <Check className="size-3.5" aria-hidden="true" /> 已复制
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" aria-hidden="true" /> 复制地址
                  </>
                )}
              </Button>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <SegmentedControl
                options={[
                  { value: 'claude', label: 'Claude Code' },
                  { value: 'cursor', label: 'Cursor' },
                ]}
                value={snippetTarget}
                onChange={setSnippetTarget}
                ariaLabel="配置模板的客户端"
              />
              <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy('snippet', snippet)}>
                {copiedKey === 'snippet' ? (
                  <>
                    <Check className="size-3.5" aria-hidden="true" /> 已复制配置
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" aria-hidden="true" /> 复制 JSON 配置
                  </>
                )}
              </Button>
            </div>
            <pre className="mt-2 max-h-[420px] overflow-auto rounded-[8px] border border-line bg-soft p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-ink">
              {snippet}
            </pre>

            <details className="mt-3 rounded-[8px] border border-line bg-soft">
              <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-mut hover:text-ink">
                查看对外暴露的工具清单（共 {(data?.tools ?? []).length} 个：只读 {readTools.length} · 受控写入{' '}
                {writeTools.length}）
              </summary>
              <div className="grid gap-4 border-t border-line bg-bg p-3 sm:grid-cols-2">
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
            </details>
          </DataCard>

          <section>
            <Toolbar>
              <ToolbarSpacer />
              <ToolbarCount>共 {data?.items.length ?? 0} 个令牌</ToolbarCount>
              {canWrite ? (
                <Button
                  onClick={() => {
                    setFormError(null)
                    setForm(EMPTY_TOKEN_FORM)
                    setCreateOpen(true)
                  }}
                >
                  <Plus className="size-4" aria-hidden="true" /> 新建令牌
                </Button>
              ) : null}
            </Toolbar>

            <Notice tone="info">
              <b>安全提示：</b>服务端仅存令牌 SHA-256 哈希，明文只在签发瞬间展示一次；如怀疑泄露请立即吊销，吊销后请求立刻返回 401。
            </Notice>

            {!data || data.items.length === 0 ? (
              <EmptyState
                icon={KeyRound}
                title="还没有 API 访问令牌"
                description="创建令牌后即可在外部 AI 客户端连接本实例的 MCP 服务。"
              />
            ) : (
              <DataCard>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>令牌</TableHead>
                      <TableHead>权限范围</TableHead>
                      <TableHead>签发人</TableHead>
                      <TableHead>创建时间</TableHead>
                      <TableHead>最近使用</TableHead>
                      <TableHead>有效期</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead className={ACTIONS_HEAD_CLASS}>操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.items.map((token) => {
                      const status = tokenStatusMeta(token)
                      const menu: RowActionItem[] =
                        canWrite && !token.revokedAt
                          ? [{ label: '吊销', destructive: true, onSelect: () => setPendingRevoke(token) }]
                          : []
                      return (
                        <TableRow key={token.id}>
                          <TableCell className="whitespace-normal">
                            <span className="font-medium text-ink">{token.name}</span>
                            <span className="block font-mono text-[12px] text-mut">{token.prefix}…</span>
                            {token.description ? (
                              <span className="mt-0.5 block max-w-[260px] text-xs text-mut">{token.description}</span>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <StatusBadge dot={false}>{token.scope === 'read_write' ? '读写' : '只读'}</StatusBadge>
                          </TableCell>
                          <TableCell>{token.ownerName}</TableCell>
                          <TableCell className="text-mut">{formatTokenDateTime(token.createdAt, '—')}</TableCell>
                          <TableCell className="text-mut">{formatTokenDateTime(token.lastUsedAt, '尚未使用')}</TableCell>
                          <TableCell className="text-mut">{formatTokenDateTime(token.expiresAt, '永不过期')}</TableCell>
                          <TableCell>
                            <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                          </TableCell>
                          <TableCell className={ACTIONS_CELL_CLASS}>
                            {canWrite ? <RowActions items={menu} label={`更多操作 · ${token.name}`} /> : null}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </DataCard>
            )}
          </section>
        </>
      )}

      <FormDialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!open && !submitting) {
            setCreateOpen(false)
            setFormError(null)
          }
        }}
        title="新建 API 访问令牌"
        description="令牌绑定当前管理员身份；明文仅展示一次，请创建后及时妥善保存。"
        onSubmit={submitCreate}
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => {
                setCreateOpen(false)
                setFormError(null)
              }}
            >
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
              <Button type="button" size="sm" onClick={() => void handleCopy('raw-token', createdReveal.rawToken)}>
                {copiedKey === 'raw-token' ? (
                  <>
                    <Check className="size-3.5" aria-hidden="true" /> 已复制令牌
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" aria-hidden="true" /> 复制明文令牌
                  </>
                )}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  void handleCopy(
                    'raw-snippet',
                    buildClientSnippet(endpointUrl, 'claude', createdReveal.rawToken),
                  )
                }
              >
                {copiedKey === 'raw-snippet' ? (
                  <>
                    <Check className="size-3.5" aria-hidden="true" /> 已复制配置
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" aria-hidden="true" /> 复制带令牌的 Claude Code 配置
                  </>
                )}
              </Button>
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
          if (pendingRevoke) void confirmRevoke(pendingRevoke)
          setPendingRevoke(null)
        }}
      />
    </div>
  )
}
