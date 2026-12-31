'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ModelEntryView, ModelPurpose, TaskBindingView } from '@trend-suite/contracts'
import { Cpu, Plus } from 'lucide-react'
import { ModelEntryForm } from './ModelEntryForm'
import { ModelBindingRow } from './ModelBindingRow'
import { TestStatusBadge } from '@/features/lib/TestStatusBadge'
import { ApiError } from '@/features/lib/http'
import { formatDateTime } from '@/features/lib/format'
import {
  createModel,
  deleteModel,
  listBindings,
  listModels,
  testModel,
  updateModel,
} from '../api'
import { PURPOSE_LABELS, PROTOCOL_LABELS, findProviderPreset, type EntryForm } from '../providers'
import {
  filterModelsByPurpose,
  modelStatusMeta,
  validateModelForm,
  type PurposeFilter,
} from '../model-form'
import { ACTIONS_CELL_CLASS, ACTIONS_HEAD_CLASS, DataCard, TableSkeleton } from '@/components/ops/data-card'
import { EmptyState, ErrorState, Notice } from '@/components/ops/feedback'
import { ConfirmDialog, FormDialog } from '@/components/ops/form-dialog'
import { RowActions, type RowActionItem } from '@/components/ops/row-actions'
import { StatusBadge } from '@/components/ops/status-badge'
import {
  SegmentedControl,
  Toolbar,
  ToolbarCount,
  ToolbarSpacer,
  type SegmentOption,
} from '@/components/ops/toolbar'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

const EMPTY_FORM: EntryForm = {
  id: null,
  name: '',
  purposes: ['llm'],
  provider: '',
  custom: false,
  protocol: 'openai',
  model: '',
  baseUrl: '',
  apiKey: '',
  isDefault: false,
}

const PURPOSE_OPTIONS: readonly SegmentOption<PurposeFilter>[] = [
  { value: 'all', label: '全部' },
  ...(Object.keys(PURPOSE_LABELS) as ModelPurpose[]).map((purpose) => ({
    value: purpose as PurposeFilter,
    label: PURPOSE_LABELS[purpose],
  })),
]

/**
 * 运营配置 · 模型配置（运营台需求 M1–M5）：模型条目表 + 任务模型槽位。
 * 语音转写不再单设页签——它就是用途为语音转写的条目（按用途筛选即可）。
 */
export function OpsModelsPanel({ canWrite }: { canWrite: boolean }) {
  const [models, setModels] = useState<ModelEntryView[]>([])
  const [bindings, setBindings] = useState<TaskBindingView[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [purposeFilter, setPurposeFilter] = useState<PurposeFilter>('all')
  const [form, setForm] = useState<EntryForm | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** 正在连通性测试的条目 id：行内按钮变「测试中…」，列表徽章同步。 */
  const [testingIds, setTestingIds] = useState<ReadonlySet<string>>(new Set())
  /** 正在停用 / 启用的条目 id（行级忙碌，不锁全表）。 */
  const [togglingId, setTogglingId] = useState<string | null>(null)
  /** 待确认删除的条目（确认弹窗受控；确认后才发起删除）。 */
  const [pendingDelete, setPendingDelete] = useState<ModelEntryView | null>(null)

  const refresh = useCallback(async () => {
    try {
      const [entries, slots] = await Promise.all([listModels(), listBindings()])
      setModels(entries)
      setBindings(slots)
      setLoadError(null)
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : '模型配置加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const visible = useMemo(() => filterModelsByPurpose(models, purposeFilter), [models, purposeFilter])

  function openCreate() {
    setFormError(null)
    setForm({ ...EMPTY_FORM })
  }

  function openEdit(entry: ModelEntryView) {
    setFormError(null)
    setForm({
      id: entry.id,
      name: entry.name,
      purposes: entry.purposes,
      provider: entry.provider,
      custom: entry.provider !== '' && !findProviderPreset(entry.provider),
      protocol: entry.protocol,
      model: entry.model,
      baseUrl: entry.baseUrl ?? '',
      apiKey: '',
      isDefault: entry.isDefault,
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
    const problem = validateModelForm(form)
    if (problem) {
      setFormError(problem)
      return
    }
    setSaving(true)
    setFormError(null)
    const payload = {
      name: form.name.trim(),
      purposes: form.purposes,
      provider: form.provider.trim(),
      protocol: form.protocol,
      model: form.model.trim(),
      baseUrl: form.baseUrl.trim() || undefined,
      isDefault: form.isDefault,
    }
    try {
      if (form.id) {
        // 空串 = 保留原密钥（arch/07 §9.1）。
        await updateModel(form.id, { ...payload, apiKey: form.apiKey })
        setNotice(`已保存「${payload.name}」`)
      } else {
        await createModel({ ...payload, apiKey: form.apiKey || undefined })
        setNotice(`已新增「${payload.name}」，可到「任务模型」把它绑定到槽位`)
      }
      setForm(null)
      await refresh()
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  /**
   * 连通性测试不走页面提示条（插入/消失会把整页内容往下推）：
   * 结果随条目落库，「上次测试」列即反馈；仅请求本身异常（未配置密钥等）才报错。
   */
  async function runTest(id: string) {
    setActionError(null)
    setTestingIds((prev) => new Set(prev).add(id))
    try {
      await testModel(id)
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

  async function toggleStatus(entry: ModelEntryView) {
    const next = entry.status === 'disabled' ? 'active' : 'disabled'
    setActionError(null)
    setTogglingId(entry.id)
    try {
      await updateModel(entry.id, { status: next })
      setNotice(
        next === 'active'
          ? `已启用「${entry.name}」`
          : `已停用「${entry.name}」，它不再出现在任何槽位的下拉里`,
      )
      await refresh()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '切换状态失败')
    } finally {
      setTogglingId(null)
    }
  }

  async function remove(entry: ModelEntryView) {
    setActionError(null)
    try {
      await deleteModel(entry.id)
      setNotice(`已删除「${entry.name}」`)
      await refresh()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '删除失败')
    }
  }

  const now = Date.now()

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

      <Tabs defaultValue="entries">
        {/* 子页签内容宽、左对齐（flex-none 抵掉基类 flex-1 拉伸） */}
        <TabsList className="overflow-x-auto">
          <TabsTrigger value="entries" className="flex-none">模型条目</TabsTrigger>
          <TabsTrigger value="bindings" className="flex-none">任务模型</TabsTrigger>
        </TabsList>

        {/* ===== 模型条目 ===== */}
        <TabsContent value="entries" className="mt-4">
          <Toolbar>
            <SegmentedControl
              options={PURPOSE_OPTIONS}
              value={purposeFilter}
              onChange={setPurposeFilter}
              ariaLabel="按用途筛选"
            />
            <ToolbarSpacer />
            <ToolbarCount>
              {purposeFilter === 'all' ? `共 ${visible.length} 个条目` : `${PURPOSE_LABELS[purposeFilter]} · ${visible.length} 个条目`}
            </ToolbarCount>
            {canWrite ? (
              <Button onClick={openCreate}>
                <Plus className="size-4" aria-hidden="true" /> 新增模型
              </Button>
            ) : null}
          </Toolbar>

          {loading ? (
            <TableSkeleton columns={7} />
          ) : loadError ? (
            <ErrorState title="模型配置加载失败" message={loadError} onRetry={() => void refresh()} />
          ) : visible.length === 0 ? (
            <EmptyState
              icon={Cpu}
              title={models.length === 0 ? '还没有模型条目' : '没有匹配该用途的条目'}
              description={
                models.length === 0
                  ? '先在这里新增模型条目，再到「任务模型」把各槽位绑定到条目。'
                  : '换个用途筛选，或新增一个该用途的条目。'
              }
            />
          ) : (
            <DataCard>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>名称</TableHead>
                    <TableHead>供应商 / 协议</TableHead>
                    <TableHead>模型</TableHead>
                    <TableHead>用途</TableHead>
                    <TableHead>密钥</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>上次测试</TableHead>
                    <TableHead className={ACTIONS_HEAD_CLASS}>操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visible.map((entry) => {
                    const status = modelStatusMeta(entry, now)
                    const testing = testingIds.has(entry.id)
                    const menu: RowActionItem[] = [
                      { label: '编辑', onSelect: () => openEdit(entry) },
                      {
                        label: entry.status === 'disabled' ? '启用' : '停用',
                        disabled: togglingId === entry.id,
                        onSelect: () => void toggleStatus(entry),
                      },
                      {
                        label: '删除',
                        destructive: true,
                        separatorBefore: true,
                        onSelect: () => setPendingDelete(entry),
                      },
                    ]
                    return (
                      <TableRow key={entry.id}>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-ink">{entry.name}</span>
                            {entry.isDefault ? (
                              <StatusBadge tone="info" dot={false}>默认</StatusBadge>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell>
                          {entry.provider}
                          <span className="block text-xs text-mut">{PROTOCOL_LABELS[entry.protocol]}</span>
                        </TableCell>
                        <TableCell className="font-mono text-[12.5px]">
                          {entry.model}
                          {entry.baseUrl ? (
                            <span className="block max-w-[240px] truncate font-sans text-xs text-mut" title={entry.baseUrl}>
                              {entry.baseUrl}
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {entry.purposes.map((purpose: ModelPurpose) => (
                              <StatusBadge key={purpose} dot={false}>
                                {PURPOSE_LABELS[purpose]}
                              </StatusBadge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-[12.5px] text-mut">
                          {entry.apiKeyMasked ?? '未配置'}
                        </TableCell>
                        <TableCell>
                          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col items-start gap-0.5">
                            <TestStatusBadge
                              testing={testing}
                              result={entry.lastTestResult}
                              latencyMs={entry.lastTestLatencyMs}
                              error={entry.lastTestError}
                              testedAt={entry.lastTestedAt}
                            />
                            {entry.lastTestedAt ? (
                              <span className="text-xs text-faint">{formatDateTime(entry.lastTestedAt)}</span>
                            ) : null}
                          </div>
                        </TableCell>
                        <TableCell className={ACTIONS_CELL_CLASS}>
                          {canWrite ? (
                            <RowActions items={menu} label={`更多操作 · ${entry.name}`}>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={testing}
                                onClick={() => void runTest(entry.id)}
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
            连通性测试会真实调用一次（最小请求，需计费）；额度耗尽或连接中断进入冷却，引用该条目的任务自动切备用，冷却结束自动恢复。
          </p>
        </TabsContent>

        {/* ===== 任务模型 ===== */}
        <TabsContent value="bindings" className="mt-4">
          <Notice tone="info">
            <b>主备切换规则</b>：主模型额度耗尽或连接中断的冷却期内自动切备用，冷却结束自动恢复；主备皆不可用时任务失败并告警。换绑后当日已生成的产物不会自动重算。
          </Notice>
          <p className="mb-3 text-[12.5px] text-mut">每槽位绑定主模型（必填）与可选备用；备用不可与主模型相同。</p>

          <div className="bind-rows">
            {bindings.map((binding) => (
              <ModelBindingRow
                key={binding.task}
                binding={binding}
                models={models}
                canWrite={canWrite}
                testingIds={testingIds}
                onTest={runTest}
                onChanged={refresh}
              />
            ))}
          </div>
          <p className="mt-3 text-xs leading-relaxed text-faint">
            下拉只列出与槽位用途匹配且启用的条目；主备两次调用均入账用量账本。
          </p>
        </TabsContent>
      </Tabs>

      <FormDialog
        open={form !== null}
        onOpenChange={(open) => {
          if (!open) closeForm()
        }}
        title={form?.id ? `编辑模型条目「${form.name}」` : '新增模型条目'}
        description="条目建好后，到「任务模型」把它绑定到槽位。密钥加密存储，保存后不再回显。"
        size="lg"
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
        {form ? <ModelEntryForm form={form} setForm={setForm} /> : null}
      </FormDialog>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title={`删除模型条目「${pendingDelete?.name}」？`}
        description="已绑定的任务槽会失去该条目，操作不可恢复。"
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

