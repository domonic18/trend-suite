'use client'

import { useCallback, useEffect, useState } from 'react'
import type { AsrChannelView, ModelEntryView, TaskBindingView } from '@trend-suite/contracts'
import { Cpu, Plus, Trash2 } from 'lucide-react'
import { ModelEntryForm } from './ModelEntryForm'
import { ModelBindingRow } from './ModelBindingRow'
import { TestStatusBadge } from '@/features/lib/TestStatusBadge'
import { ApiError } from '@/features/lib/http'
import {
  createModel,
  deleteModel,
  getAsrChannel,
  listBindings,
  listModels,
  testModel,
  updateModel,
} from '../api'
import { findProviderPreset, PURPOSE_LABELS, PROTOCOL_LABELS, type EntryForm } from '../providers'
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
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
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

export function OpsModelsPanel({ canWrite }: { canWrite: boolean }) {
  const [models, setModels] = useState<ModelEntryView[]>([])
  const [bindings, setBindings] = useState<TaskBindingView[]>([])
  const [channel, setChannel] = useState<AsrChannelView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [form, setForm] = useState<EntryForm | null>(null)
  const [busy, setBusy] = useState(false)
  /** 正在连通性测试的条目 id：行内按钮变「测试中…」，列表徽章同步。 */
  const [testingIds, setTestingIds] = useState<ReadonlySet<string>>(new Set())
  /** 待确认删除的条目（AlertDialog 受控；确认后才发起删除）。 */
  const [pendingDelete, setPendingDelete] = useState<ModelEntryView | null>(null)

  const refresh = useCallback(async () => {
    try {
      const [entries, slots, asr] = await Promise.all([
        listModels(),
        listBindings(),
        getAsrChannel(),
      ])
      setModels(entries)
      setBindings(slots)
      setChannel(asr)
      setError(null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '模型配置加载失败')
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  function edit(entry: ModelEntryView) {
    setNotice(null)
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

  /** ASR 渠道的编辑目标：默认 asr 条目优先，其次任意含 asr 用途的条目。 */
  function findAsrEntry(): ModelEntryView | null {
    return (
      models.find((m) => m.purposes.includes('asr') && m.isDefault) ??
      models.find((m) => m.purposes.includes('asr')) ??
      null
    )
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!form) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      if (form.id) {
        await updateModel(form.id, {
          name: form.name,
          purposes: form.purposes,
          provider: form.provider,
          protocol: form.protocol,
          model: form.model,
          baseUrl: form.baseUrl || undefined,
          apiKey: form.apiKey,
          isDefault: form.isDefault,
        })
        setNotice('已保存')
      } else {
        await createModel({
          name: form.name,
          purposes: form.purposes,
          provider: form.provider,
          protocol: form.protocol,
          model: form.model,
          baseUrl: form.baseUrl || undefined,
          apiKey: form.apiKey || undefined,
          isDefault: form.isDefault,
        })
        setNotice('已新增')
      }
      setForm(null)
      await refresh()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  /**
   * 连通性测试不走顶部横幅（横幅插入/消失会把整页内容往下推）：
   * 结果随条目落库，「上次测试」徽章即反馈；仅请求本身异常（未配置密钥等）才横幅报错。
   */
  async function runTest(id: string) {
    setError(null)
    setTestingIds((prev) => new Set(prev).add(id))
    try {
      await testModel(id)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '测试失败')
    } finally {
      setTestingIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
    await refresh()
  }

  async function remove(id: string) {
    setError(null)
    try {
      await deleteModel(id)
      await refresh()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '删除失败')
    }
  }

  return (
    <section>
      {/* 新增/编辑走对话框：单一挂载点（此前只在 ASR 区按用途条件渲染，普通条目
          点编辑/新增时 state 变了但无处渲染——「点击没反应」的根因） */}
      <Dialog open={form !== null} onOpenChange={(open) => !open && setForm(null)}>
        <DialogContent className="max-h-[85vh] max-w-[760px] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{form?.id ? '编辑模型条目' : '新增模型条目'}</DialogTitle>
          </DialogHeader>
          {form ? (
            <ModelEntryForm
              form={form}
              busy={busy}
              error={error}
              setForm={setForm}
              onSubmit={submit}
              onCancel={() => setForm(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <Tabs defaultValue="entries">
        {/* 子页签内容宽、左对齐（flex-none 抵掉基类 flex-1 拉伸）——
            通栏底线保留，对齐原型 .ops-tabs 形态。 */}
        <TabsList className="overflow-x-auto">
          <TabsTrigger value="entries" className="flex-none">模型条目</TabsTrigger>
          <TabsTrigger value="bindings" className="flex-none">任务模型</TabsTrigger>
          <TabsTrigger value="asr" className="flex-none">ASR 渠道</TabsTrigger>
        </TabsList>

        {/* ===== 模型条目 ===== */}
        <TabsContent value="entries" className="mt-4">
          <div className="settings-heading">
            <h3>模型条目</h3>
            {canWrite ? (
              <Button size="sm" onClick={() => setForm({ ...EMPTY_FORM })}>
                <Plus className="size-4" /> 新增
              </Button>
            ) : null}
          </div>

          {models.length === 0 ? (
            <div className="settings-empty">
              <Cpu className="size-8 text-pri" strokeWidth={1.3} aria-hidden="true" />
              <h4>还没有模型条目</h4>
              <p className="mb-0 mt-1.5 text-[12.5px]">
                先在这里新增模型条目，再到「任务模型」页把各槽位绑定到条目。
              </p>
            </div>
          ) : (
            models.map((entry) => (
              <div className="settings-row" key={entry.id}>
                <div className="row-info">
                  <div className="row-name">
                    <h4>{entry.name}</h4>
                    {entry.isDefault ? (
                      <Badge className="rounded-full bg-pri-soft px-2 py-0.5 text-[11px] font-medium text-primary">
                        默认
                      </Badge>
                    ) : null}
                  </div>
                  <div className="row-meta">
                    <code>{entry.model}</code>
                    <span>{entry.purposes.map((p) => PURPOSE_LABELS[p]).join(' + ')}</span>
                    <span>{PROTOCOL_LABELS[entry.protocol]}</span>
                    <span>
                      {entry.apiKeyMasked ? '已配密钥' : '未配密钥'} ·{' '}
                      {entry.status === 'active' ? '启用' : entry.status === 'cooling' ? '冷却' : '禁用'}
                    </span>
                  </div>
                </div>
                <div className="row-controls">
                  <TestStatusBadge
                    testing={testingIds.has(entry.id)}
                    result={entry.lastTestResult}
                    latencyMs={entry.lastTestLatencyMs}
                    error={entry.lastTestError}
                    testedAt={entry.lastTestedAt}
                  />
                  {canWrite ? (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={testingIds.has(entry.id)}
                        onClick={() => void runTest(entry.id)}
                      >
                        {testingIds.has(entry.id) ? '测试中…' : '测试连接'}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => edit(entry)}>
                        编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-destructive hover:text-destructive"
                        aria-label="删除条目"
                        onClick={() => setPendingDelete(entry)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
            ))
          )}
          <p className="settings-note">
            连通性测试会真实调用一次（最小请求，需计费）；额度耗尽或连接中断进入冷却，
            引用该条目的任务自动切备用，冷却结束自动恢复。
          </p>
        </TabsContent>

        {/* ===== 任务模型 ===== */}
        <TabsContent value="bindings" className="mt-4">
          <div className="settings-heading">
            <h3>任务模型</h3>
          </div>
          <p className="bind-sub">
            每槽位绑定主模型（必填）与可选备用；备用不可与主模型相同。
          </p>
          <div className="bind-rule">
            <span aria-hidden="true">ⓘ</span>
            <div>
              <b>主备切换规则</b>
              ：主模型额度耗尽或连接中断的冷却期内自动切备用，冷却结束自动恢复；主备皆不可用时任务失败并告警。换绑后当日已生成的产物不会自动重算。
            </div>
          </div>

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
          <p className="settings-note">
            下拉只列出与槽位用途匹配且启用的条目；主备两次调用均入账用量账本。
          </p>
        </TabsContent>

        {/* ===== ASR 渠道 ===== */}
        <TabsContent value="asr" className="mt-4">
          <div className="settings-heading">
            <h3>ASR 渠道</h3>
            {canWrite ? (
              <Button
                size="sm"
                onClick={() => {
                  const asr = findAsrEntry()
                  if (asr) edit(asr)
                  else setForm({ ...EMPTY_FORM, purposes: ['asr'], protocol: 'minimax' })
                }}
              >
                <Plus className="size-4" /> 编辑配置
              </Button>
            ) : null}
          </div>
          <p className="bind-sub">长音频转写与增量转写共用此配置 · 保存即刻生效。</p>

          {channel ? (
            <div className="settings-row">
              <div className="row-info">
                <div className="row-name">
                  <h4>{channel.provider || '未配置'}</h4>
                </div>
                <div className="row-meta">
                  {channel.model ? <code>{channel.model}</code> : null}
                  <span>{PROTOCOL_LABELS[channel.protocol]}</span>
                  {channel.baseUrl ? <span>{channel.baseUrl}</span> : null}
                  <span>{channel.apiKeyMasked ? '已配密钥' : '未配密钥'} · {channel.status === 'active' ? '启用' : channel.status === 'cooling' ? '冷却' : '禁用'}</span>
                  <span>单条音频 ≤ {channel.maxAudioSeconds}s</span>
                  {channel.hotwordSupported ? <span>热词 {channel.hotwordCount} 个</span> : null}
                </div>
              </div>
              <div className="row-controls">
                <TestStatusBadge
                  testing={channel.modelId !== null && testingIds.has(channel.modelId)}
                  result={channel.lastTestResult}
                  latencyMs={channel.lastTestLatencyMs}
                  error={channel.lastTestError}
                  testedAt={channel.lastTestedAt}
                />
              </div>
            </div>
          ) : (
            <div className="empty">ASR 渠道加载中…</div>
          )}
        </TabsContent>
      </Tabs>

      {error && form === null ? (
        <Alert variant="destructive" className="mb-3.5">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {notice ? (
        <Alert className="mb-3.5 border-transparent bg-success-soft text-success">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}

      <AlertDialog open={pendingDelete !== null} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除模型条目「{pendingDelete?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              已绑定的任务槽会失去该条目，操作不可恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingDelete) void remove(pendingDelete.id)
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
