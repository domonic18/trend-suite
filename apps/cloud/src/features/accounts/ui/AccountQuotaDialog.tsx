'use client'

import { useCallback, useEffect, useId, useState } from 'react'
import type { AccountListItem, AccountQuotaDetailResponse, QuotaLedgerEntryView } from '@trend-suite/contracts'
import { ApiError } from '@/features/lib/http'
import { formatDateTime, formatNum } from '@/features/lib/format'
import { getOpsAccountQuota, grantOpsQuota } from '../api'
import { Notice } from '@/components/kit/feedback'
import { Field, FieldGrid } from '@/components/kit/field'
import { FormDialog } from '@/components/kit/form-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const LEDGER_REASON: Record<string, string> = {
  ops_grant: '运营发放',
  signup_grant: '注册赠送',
  student_qa: '问答消耗',
}

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ui-${crypto.randomUUID()}`
  }
  return `ui-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/** 额度弹窗（运营台需求 A3）：余额 / 累计消耗 / 最近流水 + 发放。 */
export function AccountQuotaDialog({
  account,
  onOpenChange,
  onGranted,
}: {
  account: AccountListItem | null
  onOpenChange: (open: boolean) => void
  /** 发放成功（列表余额需刷新）。 */
  onGranted: (message: string) => void
}) {
  const id = useId()
  const [detail, setDetail] = useState<AccountQuotaDetailResponse | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [delta, setDelta] = useState('')
  const [note, setNote] = useState('')
  const [grantKey, setGrantKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const loadQuota = useCallback(async (userId: string) => {
    try {
      setDetail(await getOpsAccountQuota(userId))
      setLoadError(null)
    } catch (err) {
      setDetail(null)
      setLoadError(err instanceof ApiError ? err.message : '额度信息加载失败')
    }
  }, [])

  useEffect(() => {
    if (!account) return
    setDetail(null)
    setLoadError(null)
    setError(null)
    setDelta('')
    setNote('')
    setGrantKey(newIdempotencyKey())
    void loadQuota(account.id)
  }, [account, loadQuota])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!account) return
    setError(null)
    const amount = Number(delta)
    if (!Number.isInteger(amount) || amount < 1 || amount > 100000) {
      setError('发放次数须为 1–100000 的整数')
      return
    }
    const trimmedNote = note.trim()
    setBusy(true)
    try {
      const res = await grantOpsQuota(account.id, {
        delta: amount,
        ...(trimmedNote ? { note: trimmedNote } : {}),
        idempotencyKey: grantKey,
      })
      setDelta('')
      setNote('')
      setGrantKey(newIdempotencyKey())
      await loadQuota(account.id)
      onGranted(`已向「${account.username}」发放 ${formatNum(amount)} 次额度，当前余额 ${formatNum(res.balance)} 次`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '发放额度失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <FormDialog
      open={account !== null}
      onOpenChange={(next) => {
        if (!next && !busy) onOpenChange(false)
      }}
      title={`额度 · ${account?.displayName ?? account?.username}`}
      description="发放问答额度并查看最近流水；同一提交幂等不重复入账。"
      onSubmit={submit}
      footer={
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            关闭
          </Button>
          <Button type="submit" disabled={busy || detail === null}>
            {busy ? '发放中…' : '发放额度'}
          </Button>
        </>
      }
    >
      {loadError ? (
        <Notice tone="error" className="mb-3.5">
          {loadError}
        </Notice>
      ) : null}
      {error ? (
        <Notice tone="error" className="mb-3.5">
          {error}
        </Notice>
      ) : null}
      <FieldGrid>
        <div className="grid gap-0.5 rounded-md border border-line bg-soft px-3 py-2.5">
          <span className="text-[11.5px] text-mut">剩余额度</span>
          <b className="text-base tabular-nums text-ink">{detail ? `${formatNum(detail.balance)} 次` : '…'}</b>
        </div>
        <div className="grid gap-0.5 rounded-md border border-line bg-soft px-3 py-2.5">
          <span className="text-[11.5px] text-mut">累计消耗</span>
          <b className="text-base tabular-nums text-ink">{detail ? `${formatNum(detail.consumed)} 次` : '…'}</b>
        </div>
        <Field label="发放次数" htmlFor={`${id}-delta`} required hint="整数 1–100000。">
          <Input
            id={`${id}-delta`}
            type="number"
            inputMode="numeric"
            min={1}
            max={100000}
            step={1}
            value={delta}
            onChange={(e) => setDelta(e.target.value)}
            placeholder="如 100"
          />
        </Field>
        <Field label="备注" htmlFor={`${id}-note`} hint="选填，记录在流水摘要中（≤120 字）。">
          <Input
            id={`${id}-note`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={120}
            placeholder="选填"
          />
        </Field>
      </FieldGrid>

      <div className="mt-4 border-t border-line pt-3">
        <h4 className="mb-1 text-[12.5px] font-semibold text-ink">最近流水</h4>
        {!detail ? (
          loadError ? null : (
            <p className="py-3 text-[12.5px] text-mut">额度信息加载中…</p>
          )
        ) : detail.ledger.length === 0 ? (
          <p className="py-3 text-[12.5px] text-mut">还没有额度流水</p>
        ) : (
          <div className="divide-y divide-line">
            {detail.ledger.map((entry: QuotaLedgerEntryView) => (
              <div key={entry.id} className="flex items-baseline justify-between gap-3 py-1.5 text-[12.5px]">
                <span className="min-w-0">
                  <b className={entry.delta < 0 ? 'tabular-nums text-destructive' : 'tabular-nums text-success'}>
                    {entry.delta > 0 ? `+${formatNum(entry.delta)}` : formatNum(entry.delta)}
                  </b>{' '}
                  {LEDGER_REASON[entry.reason] ?? entry.reason}
                  {entry.summary ? <span className="text-mut"> · {entry.summary}</span> : null}
                </span>
                <span className="shrink-0 text-mut">{formatDateTime(entry.createdAt)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </FormDialog>
  )
}
