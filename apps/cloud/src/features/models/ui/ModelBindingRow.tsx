'use client'

import { memo, useEffect, useState } from 'react'
import { ApiError } from '@/features/lib/http'
import type { ModelEntryView, TaskBindingView } from '@trend-suite/contracts'
import { saveBinding } from '../api'
import { PURPOSE_LABELS } from '../providers'
import { TestStatusBadge } from '@/features/lib/TestStatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/**
 * 任务槽位绑定行（原型 ops-models.html「任务模型」页形态）：一行一槽位——
 * 左任务块（中文名 + 说明文案 + 弱化的英文键），右侧主/备下拉与操作；
 * 「测试主模型」复用条目测试通道，结果随条目落库并内联徽章展示；
 * 保存/测试反馈在行内，不动页面级横幅。
 */
export const ModelBindingRow = memo(function ModelBindingRow(props: {
  binding: TaskBindingView
  models: ModelEntryView[]
  canWrite: boolean
  testingIds: ReadonlySet<string>
  onTest: (modelId: string) => Promise<void>
  onChanged: () => Promise<void>
}) {
  const usable = props.models.filter(
    (m) => m.purposes.includes(props.binding.purpose) && m.status === 'active',
  )
  const [primary, setPrimary] = useState(props.binding.primaryModelId ?? '')
  const [backup, setBackup] = useState(props.binding.backupModelId ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setPrimary(props.binding.primaryModelId ?? '')
    setBackup(props.binding.backupModelId ?? '')
  }, [props.binding.primaryModelId, props.binding.backupModelId])

  async function save() {
    if (!primary) return
    setBusy(true)
    setError(null)
    setSaved(false)
    try {
      await saveBinding({
        task: props.binding.task,
        primaryModelId: primary,
        backupModelId: backup || null,
      })
      setSaved(true)
      await props.onChanged()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '绑定保存失败')
    } finally {
      setBusy(false)
    }
  }

  const primaryEntry = props.models.find((m) => m.id === primary) ?? null
  const testing = primaryEntry !== null && props.testingIds.has(primaryEntry.id)

  return (
    <div className="bind-row" role="group" aria-label={`${props.binding.taskLabel}绑定`}>
      <div className="bind-task">
        <div className="bind-task-name">
          <b>{props.binding.taskLabel}</b>
          <Badge>{PURPOSE_LABELS[props.binding.purpose]}</Badge>
        </div>
        <div className="bind-task-desc">{props.binding.description}</div>
        <code className="bind-task-key">{props.binding.task}</code>
      </div>

      <div className="bind-sel">
        <Label className="text-[12px] text-mut">主模型（必选）</Label>
        <Select
          value={primary}
          disabled={!props.canWrite}
          onValueChange={(v) => {
            setPrimary(v)
            setSaved(false)
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="请选择" />
          </SelectTrigger>
          <SelectContent>
            {usable.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.name}（{m.model}）
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="bind-status">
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

      <div className="bind-sel">
        <Label className="text-[12px] text-mut">备用模型（冷却时自动顶上）</Label>
        <Select
          value={backup}
          disabled={!props.canWrite}
          onValueChange={(v) => {
            setBackup(v)
            setSaved(false)
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="不配备用" />
          </SelectTrigger>
          <SelectContent>
            {usable
              .filter((m) => m.id !== primary)
              .map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.name}（{m.model}）
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>

      {props.canWrite ? (
        <div className="bind-ops">
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!primary || testing}
              onClick={() => void props.onTest(primary)}
            >
              {testing ? '测试中…' : '测试主模型'}
            </Button>
            <Button size="sm" disabled={busy || !primary} onClick={() => void save()}>
              {busy ? '保存中…' : '保存'}
            </Button>
          </div>
          {error ? <p className="bind-feedback err">{error}</p> : null}
          {saved && !error ? <p className="bind-feedback ok">已保存，下一次任务即生效</p> : null}
        </div>
      ) : null}
    </div>
  )
})
