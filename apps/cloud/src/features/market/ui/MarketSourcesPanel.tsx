'use client'

import { useCallback, useEffect, useId, useState } from 'react'
import type { MarketQuoteSourceView } from '@trend-suite/contracts'
import { Plus, TrendingUp } from 'lucide-react'
import { ApiError } from '@/features/lib/http'
import { TestStatusBadge } from '@/features/lib/TestStatusBadge'
import { formatDateTime } from '@/features/lib/format'
import {
  createMarketSource,
  deleteMarketSource,
  listMarketSources,
  testMarketSource,
  updateMarketSource,
} from '../api'
import { EMPTY_SOURCE_FORM, validateSourceForm, type SourceForm } from '../source-form'
import { ACTIONS_CELL_CLASS, ACTIONS_HEAD_CLASS, DataCard, TableSkeleton } from '@/components/ops/data-card'
import { EmptyState, ErrorState, Notice } from '@/components/ops/feedback'
import { Field, FieldGrid, SwitchRow } from '@/components/ops/field'
import { ConfirmDialog, FormDialog } from '@/components/ops/form-dialog'
import { RowActions, type RowActionItem } from '@/components/ops/row-actions'
import { StatusBadge } from '@/components/ops/status-badge'
import { Toolbar, ToolbarCount, ToolbarSpacer } from '@/components/ops/toolbar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

/**
 * 运营配置 · 行情源（教师端需求 P4 / 运营台需求 Q1–Q4）：K 线来源不再写死，运营在此维护。
 * 新建 / 编辑走与模型条目同一套弹窗骨架（规范 §4），不占用列表区。
 */
export function MarketSourcesPanel({ canWrite }: { canWrite: boolean }) {
  const id = useId()
  const [sources, setSources] = useState<MarketQuoteSourceView[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [form, setForm] = useState<SourceForm | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** 正在连通性测试的条目 id：行内按钮变「测试中…」，列表徽章同步。 */
  const [testingIds, setTestingIds] = useState<ReadonlySet<string>>(new Set())
  /** 待确认删除的源（确认弹窗受控；默认源不可删）。 */
  const [pendingDelete, setPendingDelete] = useState<MarketQuoteSourceView | null>(null)

  const refresh = useCallback(async () => {
    try {
      setSources(await listMarketSources())
      setLoadError(null)
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : '行情源加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  function openCreate() {
    setFormError(null)
    setForm({ ...EMPTY_SOURCE_FORM })
  }

  function openEdit(source: MarketQuoteSourceView) {
    setFormError(null)
    setForm({
      id: source.id,
      name: source.name,
      baseUrl: source.baseUrl,
      note: source.note ?? '',
      enabled: source.enabled,
      isDefault: source.isDefault,
    })
  }

  function closeForm() {
    if (saving) return
    setForm(null)
    setFormError(null)
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!form) return
    const problem = validateSourceForm(form)
    if (problem) {
      setFormError(problem)
      return
    }
    setSaving(true)
    setFormError(null)
    const payload = {
      name: form.name.trim(),
      baseUrl: form.baseUrl.trim(),
      note: form.note.trim() === '' ? null : form.note.trim(),
      enabled: form.enabled,
      isDefault: form.isDefault,
    }
    try {
      if (form.id) {
        await updateMarketSource(form.id, payload)
        setNotice(`已保存「${payload.name}」`)
      } else {
        await createMarketSource({ ...payload, note: payload.note ?? undefined })
        setNotice(`已新增「${payload.name}」，可在行内测试连接`)
      }
      setForm(null)
      await refresh()
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  /** 测试结果随条目落库（与模型配置同一呈现口径），仅请求本身异常才报错。 */
  async function runTest(id: string) {
    setActionError(null)
    setTestingIds((prev) => new Set(prev).add(id))
    try {
      await testMarketSource(id)
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '测试失败')
    } finally {
      setTestingIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
    await refresh()
  }

  async function remove(source: MarketQuoteSourceView) {
    setActionError(null)
    try {
      await deleteMarketSource(source.id)
      setNotice(`已删除「${source.name}」`)
      await refresh()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '删除失败')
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

      <Toolbar>
        <ToolbarSpacer />
        <ToolbarCount>共 {sources.length} 个行情源</ToolbarCount>
        {canWrite ? (
          <Button onClick={openCreate}>
            <Plus className="size-4" aria-hidden="true" /> 新增行情源
          </Button>
        ) : null}
      </Toolbar>

      {loading ? (
        <TableSkeleton rows={3} columns={5} />
      ) : loadError ? (
        <ErrorState title="行情源加载失败" message={loadError} onRetry={() => void refresh()} />
      ) : sources.length === 0 ? (
        <EmptyState
          icon={TrendingUp}
          title="还没有行情源"
          description="新增一个行情源并设为默认，K 线取数即走它；不配置时回退环境变量里的默认地址。"
        />
      ) : (
        <DataCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>名称</TableHead>
                <TableHead>Base URL</TableHead>
                <TableHead>备注</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>上次测试</TableHead>
                <TableHead className={ACTIONS_HEAD_CLASS}>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sources.map((source) => {
                const testing = testingIds.has(source.id)
                const menu: RowActionItem[] = [
                  { label: '编辑', onSelect: () => openEdit(source) },
                  {
                    label: '删除',
                    destructive: true,
                    separatorBefore: true,
                    disabled: source.isDefault,
                    onSelect: () => setPendingDelete(source),
                  },
                ]
                return (
                  <TableRow key={source.id}>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-ink">{source.name}</span>
                        {source.isDefault ? (
                          <StatusBadge tone="info" dot={false}>默认</StatusBadge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-[12.5px]">{source.baseUrl}</TableCell>
                    <TableCell className="max-w-[260px] truncate text-mut" title={source.note ?? undefined}>
                      {source.note ?? '—'}
                    </TableCell>
                    <TableCell>
                      <StatusBadge tone={source.enabled ? 'success' : 'neutral'}>
                        {source.enabled ? '启用' : '已停用'}
                      </StatusBadge>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-0.5">
                        <TestStatusBadge
                          testing={testing}
                          result={source.lastTestResult}
                          latencyMs={source.lastTestLatencyMs}
                          error={source.lastTestError}
                          testedAt={source.lastTestedAt}
                        />
                        {source.lastTestedAt ? (
                          <span className="text-xs text-faint">{formatDateTime(source.lastTestedAt)}</span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className={ACTIONS_CELL_CLASS}>
                      {canWrite ? (
                        <RowActions
                          items={menu}
                          label={`更多操作 · ${source.name}`}
                          note={source.isDefault ? '默认行情源不能删除，先把其他源设为默认' : undefined}
                        >
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={testing}
                            onClick={() => void runTest(source.id)}
                          >
                            {testing ? '测试中…' : '测试连接'}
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
        默认源用于全部 K 线取数；删除后运行时回退环境变量默认地址。默认源不可删除，需先把其他源设为默认。
      </p>

      <FormDialog
        open={form !== null}
        onOpenChange={(open) => {
          if (!open) closeForm()
        }}
        title={form?.id ? `编辑行情源「${form.name}」` : '新增行情源'}
        description="保存后列表即时刷新；可在行内测试连接，确认取数可用。"
        onSubmit={submit}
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
            <Field label="名称" htmlFor={`${id}-name`} required>
              <Input
                id={`${id}-name`}
                value={form.name}
                maxLength={64}
                placeholder="如：腾讯 fqkline"
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Base URL" htmlFor={`${id}-base-url`} required>
              <Input
                id={`${id}-base-url`}
                value={form.baseUrl}
                maxLength={255}
                placeholder="如：https://web.ifzq.gtimg.cn"
                onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
              />
            </Field>
            <Field label="备注" htmlFor={`${id}-note`} className="sm:col-span-2">
              <Input
                id={`${id}-note`}
                value={form.note}
                maxLength={255}
                placeholder="选填，如：日线 / 周线前复权"
                onChange={(e) => setForm({ ...form, note: e.target.value })}
              />
            </Field>
            <SwitchRow
              id={`${id}-enabled`}
              label="启用"
              description="停用后不会被取数选中。"
              checked={form.enabled}
              onCheckedChange={(checked) => setForm({ ...form, enabled: checked })}
              className="sm:col-span-2"
            />
            <SwitchRow
              id={`${id}-default`}
              label="设为默认源"
              description="默认源不可删除；K 线取数优先用它，至多一个。"
              checked={form.isDefault}
              onCheckedChange={(checked) => setForm({ ...form, isDefault: checked })}
              className="sm:col-span-2"
            />
          </FieldGrid>
        ) : null}
      </FormDialog>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title={`删除行情源「${pendingDelete?.name}」？`}
        description="删除后运行时回退环境变量默认地址，操作不可恢复。"
        confirmLabel="删除"
        destructive
        onConfirm={() => {
          if (pendingDelete) void remove(pendingDelete)
          setPendingDelete(null)
        }}
      />
    </section>
  )
}
