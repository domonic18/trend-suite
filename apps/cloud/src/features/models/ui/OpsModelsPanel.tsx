'use client'

import { useState } from 'react'
import type { ModelEntryView, ModelPurpose, TaskBindingView } from '@trend-suite/contracts'
import { Cpu, Plus } from 'lucide-react'
import { ModelEntryForm } from './ModelEntryForm'
import { ModelBindingRow } from './ModelBindingRow'
import { TestStatusBadge } from '@/features/lib/TestStatusBadge'
import { formatDateTime } from '@/features/lib/format'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePendingAction } from '@/features/lib/usePendingAction'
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
import { DataTable, type DataColumn } from '@/components/kit/data-table'
import { EmptyState, Notice } from '@/components/kit/feedback'
import { ConfirmDialog, FormDialog } from '@/components/kit/form-dialog'
import { RowActions, type RowActionItem } from '@/components/kit/row-actions'
import { StatusBadge } from '@/components/kit/status-badge'
import {
  SegmentedControl,
  Toolbar,
  ToolbarCount,
  ToolbarSpacer,
  type SegmentOption,
} from '@/components/kit/toolbar'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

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

type ModelsData = { entries: ModelEntryView[]; bindings: TaskBindingView[] }

async function loadModels(): Promise<ModelsData> {
  const [entries, bindings] = await Promise.all([listModels(), listBindings()])
  return { entries, bindings }
}

/**
 * 运营配置 · 模型配置（运营台需求 M1–M5）：模型条目表 + 任务模型槽位。
 * 语音转写不再单设页签——它就是用途为语音转写的条目（按用途筛选即可）。
 */
export function OpsModelsPanel({ canWrite }: { canWrite: boolean }) {
  const resource = useAsyncResource(loadModels, [], { errorMessage: '模型配置加载失败' })
  const action = usePendingAction()
  const [notice, setNotice] = useState<string | null>(null)
  const [purposeFilter, setPurposeFilter] = useState<PurposeFilter>('all')
  const [form, setForm] = useState<EntryForm | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  /** 待确认删除的条目（确认弹窗受控；确认后才发起删除）。 */
  const [pendingDelete, setPendingDelete] = useState<ModelEntryView | null>(null)

  const models = resource.data?.entries ?? []
  const bindings = resource.data?.bindings ?? []
  const visible = filterModelsByPurpose(models, purposeFilter)
  const saving = action.isPending('save')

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
    const ok = await action.run(
      'save',
      async () => {
        if (form.id) {
          // 空串 = 保留原密钥（arch/07 §9.1）。
          await updateModel(form.id, { ...payload, apiKey: form.apiKey })
          setNotice(`已保存「${payload.name}」`)
        } else {
          await createModel({ ...payload, apiKey: form.apiKey || undefined })
          setNotice(`已新增「${payload.name}」，可到「任务模型」把它绑定到槽位`)
        }
      },
      { errorMessage: '保存失败', onError: setFormError },
    )
    if (ok) {
      setForm(null)
      resource.reload()
    }
  }

  /**
   * 连通性测试不走页面提示条（插入/消失会把整页内容往下推）：
   * 结果随条目落库，「上次测试」列即反馈；仅请求本身异常（未配置密钥等）才报错。
   */
  async function runTest(id: string) {
    await action.run(`test:${id}`, () => testModel(id), { errorMessage: '测试失败' })
    resource.reload()
  }

  function toggleStatus(entry: ModelEntryView) {
    const next = entry.status === 'disabled' ? 'active' : 'disabled'
    void action.run(
      `toggle:${entry.id}`,
      async () => {
        await updateModel(entry.id, { status: next })
        setNotice(
          next === 'active'
            ? `已启用「${entry.name}」`
            : `已停用「${entry.name}」，它不再出现在任何槽位的下拉里`,
        )
        resource.reload()
      },
      { errorMessage: '切换状态失败' },
    )
  }

  function remove(entry: ModelEntryView) {
    void action.run(
      `delete:${entry.id}`,
      async () => {
        await deleteModel(entry.id)
        setNotice(`已删除「${entry.name}」`)
        resource.reload()
      },
      { errorMessage: '删除失败' },
    )
  }

  const now = Date.now()
  const columns: DataColumn<ModelEntryView>[] = [
    {
      key: 'name',
      header: '名称',
      cell: (entry) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-ink">{entry.name}</span>
          {entry.isDefault ? (
            <StatusBadge tone="info" dot={false}>
              默认
            </StatusBadge>
          ) : null}
        </div>
      ),
    },
    {
      key: 'provider',
      header: '供应商 / 协议',
      cell: (entry) => (
        <>
          {entry.provider}
          <span className="block text-xs text-mut">{PROTOCOL_LABELS[entry.protocol]}</span>
        </>
      ),
    },
    {
      key: 'model',
      header: '模型',
      className: 'font-mono text-[12.5px]',
      cell: (entry) => (
        <>
          {entry.model}
          {entry.baseUrl ? (
            <span className="block max-w-[240px] truncate font-sans text-xs text-mut" title={entry.baseUrl}>
              {entry.baseUrl}
            </span>
          ) : null}
        </>
      ),
    },
    {
      key: 'purposes',
      header: '用途',
      cell: (entry) => (
        <div className="flex flex-wrap gap-1">
          {entry.purposes.map((purpose: ModelPurpose) => (
            <StatusBadge key={purpose} dot={false}>
              {PURPOSE_LABELS[purpose]}
            </StatusBadge>
          ))}
        </div>
      ),
    },
    {
      key: 'apiKey',
      header: '密钥',
      className: 'font-mono text-[12.5px] text-mut',
      cell: (entry) => entry.apiKeyMasked ?? '未配置',
    },
    {
      key: 'status',
      header: '状态',
      cell: (entry) => <StatusBadge tone={modelStatusMeta(entry, now).tone}>{modelStatusMeta(entry, now).label}</StatusBadge>,
    },
    {
      key: 'lastTest',
      header: '上次测试',
      cell: (entry) => (
        <div className="flex flex-col items-start gap-0.5">
          <TestStatusBadge
            testing={action.isPending(`test:${entry.id}`)}
            result={entry.lastTestResult}
            latencyMs={entry.lastTestLatencyMs}
            error={entry.lastTestError}
            testedAt={entry.lastTestedAt}
          />
          {entry.lastTestedAt ? <span className="text-xs text-faint">{formatDateTime(entry.lastTestedAt)}</span> : null}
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

      <Tabs defaultValue="entries">
        {/* 子页签内容宽、左对齐（flex-none 抵掉基类 flex-1 拉伸） */}
        <TabsList className="overflow-x-auto">
          <TabsTrigger value="entries" className="flex-none">
            模型条目
          </TabsTrigger>
          <TabsTrigger value="bindings" className="flex-none">
            任务模型
          </TabsTrigger>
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
              {purposeFilter === 'all'
                ? `共 ${visible.length} 个条目`
                : `${PURPOSE_LABELS[purposeFilter]} · ${visible.length} 个条目`}
            </ToolbarCount>
            {canWrite ? (
              <Button onClick={openCreate}>
                <Plus className="size-4" aria-hidden="true" /> 新增模型
              </Button>
            ) : null}
          </Toolbar>

          {resource.error && resource.data ? (
            <Notice tone="error" onDismiss={resource.clearError}>
              刷新失败：{resource.error}
            </Notice>
          ) : null}

          <DataTable
            rows={visible}
            columns={columns}
            getRowKey={(entry) => entry.id}
            loading={resource.loading}
            error={resource.data ? null : resource.error}
            onRetry={resource.reload}
            empty={
              <EmptyState
                icon={Cpu}
                title={models.length === 0 ? '还没有模型条目' : '没有匹配该用途的条目'}
                description={
                  models.length === 0
                    ? '先在这里新增模型条目，再到「任务模型」把各槽位绑定到条目。'
                    : '换个用途筛选，或新增一个该用途的条目。'
                }
              />
            }
            actions={
              canWrite
                ? (entry) => {
                    const menu: RowActionItem[] = [
                      { label: '编辑', onSelect: () => openEdit(entry) },
                      {
                        label: entry.status === 'disabled' ? '启用' : '停用',
                        disabled: action.isPending(`toggle:${entry.id}`),
                        onSelect: () => toggleStatus(entry),
                      },
                      {
                        label: '删除',
                        destructive: true,
                        separatorBefore: true,
                        onSelect: () => setPendingDelete(entry),
                      },
                    ]
                    const testing = action.isPending(`test:${entry.id}`)
                    return (
                      <RowActions items={menu} label={`更多操作 · ${entry.name}`}>
                        <Button variant="outline" size="sm" disabled={testing} onClick={() => void runTest(entry.id)}>
                          {testing ? '测试中…' : '测试连接'}
                        </Button>
                      </RowActions>
                    )
                  }
                : undefined
            }
          />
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

          <div className="overflow-hidden rounded-xl border border-line bg-bg">
            {bindings.map((binding) => (
              <ModelBindingRow
                key={binding.task}
                binding={binding}
                models={models}
                canWrite={canWrite}
                isTesting={(modelId) => action.isPending(`test:${modelId}`)}
                onTest={(modelId) => void runTest(modelId)}
                onChanged={resource.reload}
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
          if (pendingDelete) remove(pendingDelete)
          setPendingDelete(null)
        }}
      />
    </section>
  )
}
