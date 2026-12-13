'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  ApiTokenCreatedView,
  ApiTokenListResponse,
  ApiTokenScope,
  ApiTokenView,
} from '@trend-suite/contracts'
import { Check, Copy, KeyRound, Plus, ShieldAlert, Trash2 } from 'lucide-react'
import { ApiError } from '@/features/lib/http'
import { createApiToken, listApiTokens, revokeApiToken } from '../api'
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

function formatDateTime(iso: string | null, emptyText: string): string {
  if (!iso) return emptyText
  return iso.slice(0, 16).replace('T', ' ')
}

function tokenStatusMeta(token: ApiTokenView): { label: string; variant: 'secondary' | 'outline' | 'destructive' } {
  if (token.revokedAt) return { label: '已吊销', variant: 'destructive' }
  if (!token.active) return { label: '已过期', variant: 'outline' }
  return { label: '生效中', variant: 'secondary' }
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

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export function OutboundMcpPanel({ canWrite }: { canWrite: boolean }) {
  const [data, setData] = useState<ApiTokenListResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [origin, setOrigin] = useState('')
  const [snippetTarget, setSnippetTarget] = useState<SnippetTarget>('claude')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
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
      setError(null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '加载对外 MCP 服务与令牌失败')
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

  async function handleCopy(key: string, value: string) {
    const ok = await copyText(value)
    if (!ok) {
      setError('复制到剪贴板失败，请手动选中复制')
      return
    }
    setCopiedKey(key)
    window.setTimeout(() => {
      setCopiedKey((curr) => (curr === key ? null : curr))
    }, 1800)
  }

  async function submitCreate(event: React.FormEvent) {
    event.preventDefault()
    setFormError(null)
    setError(null)
    setNotice(null)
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
    setError(null)
    setNotice(null)
    try {
      await revokeApiToken(token.id)
      setNotice(`已吊销令牌「${token.name}」`)
      await refresh()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '吊销令牌失败')
    }
  }

  if (loading) {
    return (
      <div className="grid gap-3">
        <Skeleton className="h-[190px] w-full rounded-xl" />
        <Skeleton className="h-[120px] w-full rounded-xl" />
      </div>
    )
  }

  return (
    <div className="grid gap-6">
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {notice ? (
        <Alert className="border-transparent bg-success-soft text-success">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}

      <section className="mcp-endpoint-card">
        <div className="settings-heading mb-2">
          <div>
            <h3>对外 MCP 端点</h3>
            <p className="bind-sub mt-1 mb-0">
              无状态 Streamable HTTP（JSON），支持 Claude Code、Cursor 等客户端以 Bearer 令牌接入。
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <Badge variant="secondary">POST {endpointPath}</Badge>
            <Badge variant="outline">MCP 2025-06-18 / 2025-03-26</Badge>
          </div>
        </div>

        <div className="mcp-endpoint-row">
          <code className="mcp-endpoint-url">{endpointUrl}</code>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleCopy('endpoint', endpointUrl)}
          >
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

        <div className="mcp-snippet-head">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={snippetTarget === 'claude' ? 'secondary' : 'ghost'}
              onClick={() => setSnippetTarget('claude')}
            >
              Claude Code
            </Button>
            <Button
              type="button"
              size="sm"
              variant={snippetTarget === 'cursor' ? 'secondary' : 'ghost'}
              onClick={() => setSnippetTarget('cursor')}
            >
              Cursor
            </Button>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleCopy('snippet', snippet)}
          >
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
        <pre className="catalog-code">{snippet}</pre>

        <details className="mcp-tools-preview mt-3">
          <summary>
            查看对外暴露的工具清单（共 {(data?.tools ?? []).length} 个：只读 {readTools.length} ·
            受控写入 {writeTools.length}）
          </summary>
          <div className="mcp-outbound-tools-grid">
            <div>
              <h4 className="mcp-outbound-group-title">只读查询（read / read_write 可用）</h4>
              <ul className="mcp-tools-list">
                {readTools.map((tool) => (
                  <li key={tool.name}>
                    <code>{tool.name}</code>
                    <span>
                      <strong>{tool.title}</strong> · {tool.description}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="mcp-outbound-group-title">受控写入（仅 read_write 令牌可用）</h4>
              <ul className="mcp-tools-list">
                {writeTools.map((tool) => (
                  <li key={tool.name}>
                    <code>{tool.name}</code>
                    <span>
                      <strong>{tool.title}</strong> · {tool.description}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </details>
      </section>

      <section className="settings-section">
        <div className="settings-heading">
          <div>
            <h3>API 访问令牌</h3>
            <p className="bind-sub mt-1 mb-0">
              默认签发只读令牌；勾选读写后可触发大纲微调与起草/生产，执行时仍严格按签发人实时角色与课程归属鉴权。
            </p>
          </div>
          {canWrite ? (
            <Button
              size="sm"
              onClick={() => {
                setFormError(null)
                setForm(EMPTY_TOKEN_FORM)
                setCreateOpen(true)
              }}
            >
              <Plus className="size-4" aria-hidden="true" /> 新建令牌
            </Button>
          ) : null}
        </div>

        <div className="bind-rule">
          <span>
            <b>安全提示：</b>服务端仅存令牌 SHA-256 哈希，明文只在签发瞬间展示一次；如怀疑泄露请立即吊销，吊销后请求立刻返回 401。
          </span>
        </div>

        {!data || data.items.length === 0 ? (
          <div className="settings-empty">
            <KeyRound className="mx-auto size-8 text-pri" strokeWidth={1.3} aria-hidden="true" />
            <h4>还没有 API 访问令牌</h4>
            <p className="mt-1 text-xs">创建令牌后即可在外部 AI 客户端连接本实例的 MCP 服务。</p>
          </div>
        ) : (
          data.items.map((token) => {
            const status = tokenStatusMeta(token)
            return (
              <article className="settings-row" key={token.id}>
                <div className="row-info">
                  <div className="row-name">
                    <h4>{token.name}</h4>
                    <Badge variant={status.variant}>{status.label}</Badge>
                    <Badge variant="outline">
                      {token.scope === 'read_write' ? '读写（read_write）' : '只读（read）'}
                    </Badge>
                  </div>
                  <div className="row-meta">
                    <code>{token.prefix}…</code>
                    <span>签发人：{token.ownerName}</span>
                    <span>创建于 {formatDateTime(token.createdAt, '—')}</span>
                    <span>最近使用：{formatDateTime(token.lastUsedAt, '尚未使用')}</span>
                    <span>有效期：{formatDateTime(token.expiresAt, '永不过期')}</span>
                  </div>
                  {token.description ? (
                    <p className="mt-1.5 mb-0 text-xs text-mut">{token.description}</p>
                  ) : null}
                </div>
                <div className="row-controls">
                  {canWrite && !token.revokedAt ? (
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setPendingRevoke(token)}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" /> 吊销
                    </Button>
                  ) : null}
                </div>
              </article>
            )
          })
        )}
      </section>

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!open && !submitting) {
            setCreateOpen(false)
            setFormError(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>新建 API 访问令牌</DialogTitle>
            <DialogDescription>
              令牌绑定当前管理员身份；明文仅展示一次，请创建后及时妥善保存。
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-3.5"
            onSubmit={(event) => {
              void submitCreate(event)
            }}
          >
            {formError ? (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            ) : null}

            <div className="grid gap-1.5">
              <Label htmlFor="tok-name">令牌名称</Label>
              <Input
                id="tok-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="如：本机 Claude Code"
                required
              />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="tok-desc">用途说明（选填）</Label>
              <Input
                id="tok-desc"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="如：仅用于查询课程进度与素材要点"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="tok-scope">权限范围</Label>
                <Select
                  value={form.scope}
                  onValueChange={(value) => setForm({ ...form, scope: value as ApiTokenScope })}
                >
                  <SelectTrigger id="tok-scope">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="read">只读（推荐默认）</SelectItem>
                    <SelectItem value="read_write">读写（含微调与起草/生产）</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="tok-expire">有效期</Label>
                <Select
                  value={form.expiresInDays}
                  onValueChange={(value) => setForm({ ...form, expiresInDays: value })}
                >
                  <SelectTrigger id="tok-expire">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="never">永不过期</SelectItem>
                    <SelectItem value="30">30 天</SelectItem>
                    <SelectItem value="90">90 天</SelectItem>
                    <SelectItem value="365">365 天</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => setCreateOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? '创建中…' : '生成令牌'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={createdReveal !== null}
        onOpenChange={(open) => {
          if (!open) setCreatedReveal(null)
        }}
      >
        <DialogContent className="sm:max-w-[540px]">
          <DialogHeader>
            <DialogTitle>令牌已生成（仅展示一次）</DialogTitle>
            <DialogDescription>
              关闭此窗口后服务端不会再次显示明文；请立即复制并填入外部客户端。
            </DialogDescription>
          </DialogHeader>

          {createdReveal ? (
            <div className="grid gap-3">
              <Alert>
                <ShieldAlert className="size-4" aria-hidden="true" />
                <AlertDescription>
                  权限：{createdReveal.token.scope === 'read_write' ? '读写（read_write）' : '只读（read）'} · 名称：
                  {createdReveal.token.name}
                </AlertDescription>
              </Alert>

              <div className="mcp-raw-token-box">
                <code data-testid="created-raw-token">{createdReveal.rawToken}</code>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleCopy('raw-token', createdReveal.rawToken)}
                >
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

          <DialogFooter>
            <Button type="button" onClick={() => setCreatedReveal(null)}>
              我已保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={pendingRevoke !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRevoke(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>吊销令牌「{pendingRevoke?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              吊销后使用该令牌的外部 MCP 客户端将立即收到 401 未认证错误，且操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingRevoke) void confirmRevoke(pendingRevoke)
                setPendingRevoke(null)
              }}
            >
              确认吊销
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
