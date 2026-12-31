'use client'

import { memo, useEffect, useState } from 'react'
import type { ModelEntryView, TaskBindingView } from '@trend-suite/contracts'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { saveBinding } from '../api'
import { usableModels } from '../binding-options'
import { PURPOSE_LABELS } from '../providers'
import { TestStatusBadge } from '@/features/lib/TestStatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/** 空态占位值：模型 ID 受契约正则约束，不会与此值相撞。 */
const NO_MODEL_OPTION = '__no_usable_model__'

/**
 * 任务槽位绑定行：一行一槽位——左任务块（中文名 + 说明文案 + 弱化的英文键），
 * 右侧主/备下拉与操作；「测试主模型」复用条目测试通道，结果随条目落库并内联徽章展示；
 * 保存/测试反馈在行内，不动页面级横幅。
 */
export const ModelBindingRow = memo(function ModelBindingRow(props: {
  binding: TaskBindingView
  models: ModelEntryView[]
  canWrite: boolean
  isTesting: (modelId: string) => boolean
  onTest: (modelId: string) => void
  onChanged: () => void
}) {
  const usable = usableModels(props.models, props.binding.purpose)
  const [primary, setPrimary] = useState(props.binding.primaryModelId ?? '')
  const [backup, setBackup] = useState(props.binding.backupModelId ?? '')
  const [saved, setSaved] = useState(false)
  const action = usePendingAction()

  useEffect(() => {
    setPrimary(props.binding.primaryModelId ?? '')
    setBackup(props.binding.backupModelId ?? '')
  }, [props.binding.primaryModelId, props.binding.backupModelId])

  function save() {
    if (!primary) return
    void action.run(
      'save',
      async () => {
        await saveBinding({
          task: props.binding.task,
          primaryModelId: primary,
          backupModelId: backup || null,
        })
        setSaved(true)
        props.onChanged()
      },
      { errorMessage: '绑定保存失败' },
    )
  }

  const primaryEntry = props.models.find((m) => m.id === primary) ?? null
  const testing = primaryEntry !== null && props.isTesting(primaryEntry.id)
  const backupOptions = usableModels(props.models, props.binding.purpose, primary)
  const busy = action.isPending('save')

  return (
    <div
      role="group"
      aria-label={`${props.binding.taskLabel}绑定`}
      className="grid items-start gap-3.5 border-b border-line p-4 last:border-b-0 sm:grid-cols-2 min-[1081px]:grid-cols-[minmax(220px,250px)_minmax(210px,1fr)_minmax(210px,1fr)_auto]"
    >
      <div className="sm:col-span-2 min-[1081px]:col-span-1">
        <div className="flex flex-wrap items-center gap-2">
          <b className="text-[13px] text-ink">{props.binding.taskLabel}</b>
          <Badge>{PURPOSE_LABELS[props.binding.purpose]}</Badge>
        </div>
        <div className="mt-0.5 text-xs leading-relaxed text-mut">{props.binding.description}</div>
        <code className="mt-1 inline-block rounded-[5px] border border-line bg-soft px-1.5 font-mono text-[10.5px] text-faint">
          {props.binding.task}
        </code>
      </div>

      <div className="grid content-start gap-1.5">
        <Label className="text-[12px] text-mut">主模型（必选）</Label>
        <Select
          value={primary}
          disabled={!props.canWrite}
          onValueChange={(v) => {
            if (v === NO_MODEL_OPTION) return
            setPrimary(v)
            setSaved(false)
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="请选择" />
          </SelectTrigger>
          <SelectContent>
            {usable.length === 0 ? (
              <SelectItem value={NO_MODEL_OPTION} disabled>
                暂无匹配该用途的启用模型
              </SelectItem>
            ) : (
              usable.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.name}（{m.model}）
                </SelectItem>
              ))
            )}
          </SelectContent>
        </Select>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-mut">
          <span>连通</span>
          {primaryEntry ? (
            <TestStatusBadge
              testing={testing}
              result={primaryEntry.lastTestResult}
              latencyMs={primaryEntry.lastTestLatencyMs}
              error={primaryEntry.lastTestError}
              testedAt={primaryEntry.lastTestedAt}
            />
          ) : (
            <span>未选择</span>
          )}
        </div>
      </div>

      <div className="grid content-start gap-1.5">
        <Label className="text-[12px] text-mut">备用模型（冷却时自动顶上）</Label>
        <Select
          value={backup}
          disabled={!props.canWrite}
          onValueChange={(v) => {
            if (v === NO_MODEL_OPTION) return
            setBackup(v)
            setSaved(false)
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="不配备用" />
          </SelectTrigger>
          <SelectContent>
            {backupOptions.length === 0 ? (
              <SelectItem value={NO_MODEL_OPTION} disabled>
                {usable.length === 0 ? '暂无匹配该用途的启用模型' : '暂无其他可用模型'}
              </SelectItem>
            ) : (
              backupOptions.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.name}（{m.model}）
                </SelectItem>
              ))
            )}
          </SelectContent>
        </Select>
      </div>

      {props.canWrite ? (
        <div className="grid content-start justify-items-start gap-1.5 sm:col-span-2 min-[1081px]:col-span-1 min-[1081px]:justify-items-end">
          <div className="flex flex-wrap gap-2 min-[1081px]:justify-end">
            <Button variant="outline" size="sm" disabled={!primary || testing} onClick={() => props.onTest(primary)}>
              {testing ? '测试中…' : '测试主模型'}
            </Button>
            <Button size="sm" disabled={busy || !primary} onClick={save}>
              {busy ? '保存中…' : '保存'}
            </Button>
          </div>
          {action.error ? <p className="m-0 text-xs text-destructive">{action.error}</p> : null}
          {saved && !action.error ? <p className="m-0 text-xs text-success">已保存，下一次任务即生效</p> : null}
        </div>
      ) : null}
    </div>
  )
})
