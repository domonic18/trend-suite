'use client'

import { useState } from 'react'
import { type DslBlock, type MarketPeriod, type SectionContentView } from '@trend-suite/contracts'
import { getSectionQuotes } from '@/features/courseware/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Toggle } from '@/components/ui/toggle'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { cn } from '@/lib/utils'
import { editCaseStock, syncSectionQuotes } from '../../../api'
import { when } from '../labels'
import { ACTIONS_CLASS, Fail, PANEL_CLASS, Section, TIP_CLASS } from './parts'

/** 回放块面板：案例股代码 / 周期 / 起始时间；「保存并重读」走服务端复检 + 重证断言。 */

const STATUS_LABEL = { ok: '行情齐全', partial: '部分覆盖', unavailable: '行情源不可用' } as const
const STATUS_CLASS = { ok: 'text-success', partial: 'text-warn', unavailable: 'text-destructive' } as const
const PERIODS = [
  { value: '1d', label: '日线' },
  { value: '1w', label: '周线' },
] as const satisfies readonly { value: MarketPeriod; label: string }[]

const FIELD_CLASS = 'mb-2 flex items-center gap-2'
const FIELD_LABEL_CLASS = 'w-[52px] shrink-0 text-[12px] text-mut'

export function KlinePanel({
  courseId,
  content,
  block,
  onDone,
}: {
  courseId: string
  content: SectionContentView
  block: DslBlock
  onDone: (message?: string) => void
}) {
  const code = block.attrs.code ?? ''
  const stock = content.caseStocks.find((item) => item.code === code) ?? null
  const [nextCode, setNextCode] = useState(stock?.code ?? code)
  const [period, setPeriod] = useState<MarketPeriod>(stock?.period ?? '1d')
  const [windowStart, setWindowStart] = useState(stock?.windowStart ?? '')
  const quotes = useAsyncResource(() => getSectionQuotes(courseId, content.sectionId), [
    courseId,
    content.sectionId,
    content.bodyHash,
  ])
  const action = usePendingAction()

  if (!stock) {
    return (
      <div className={PANEL_CLASS}>
        <Section title="K 线">
          <Fail text={`回放代码 ${code || '（无）'} 不在本节案例股清单内，无法在此编辑属性。`} className="mx-0" />
        </Section>
      </div>
    )
  }

  const current = quotes.data?.stocks.find((item) => item.code === stock.code) ?? null
  const patch: Record<string, string> = {}
  if (nextCode !== stock.code) patch.code = nextCode
  if (period !== stock.period) patch.period = period
  if (windowStart !== stock.windowStart) patch.windowStart = windowStart
  const valid = /^\d{6}$/.test(nextCode) && /^\d{4}-\d{2}-\d{2}$/.test(windowStart)

  const save = () =>
    action.run(
      'save',
      async () => {
        const result = await editCaseStock(courseId, content.sectionId, {
          baseHash: content.bodyHash!,
          stockId: stock.id,
          patch,
          fetch: true,
        })
        quotes.setData(result.quotes)
        return result.warnings.length > 0
          ? `已更新：${result.warnings.join('；')}`
          : `已更新为 ${nextCode} · ${period} · ${windowStart} 起`
      },
      { errorMessage: '保存失败', onSuccess: (message) => onDone(message) },
    )

  const sync = () =>
    action.run(
      'sync',
      async () => quotes.setData((await syncSectionQuotes(courseId, content.sectionId)).quotes),
      { errorMessage: '行情同步失败' },
    )

  return (
    <div className={PANEL_CLASS}>
      <Section title="K 线 · 案例股">
        <label className={FIELD_CLASS}>
          <span className={FIELD_LABEL_CLASS}>代码</span>
          <Input
            value={nextCode}
            onChange={(event) => setNextCode(event.target.value.trim())}
            inputMode="numeric"
            maxLength={6}
            className="h-7 font-mono text-xs"
            aria-label="股票代码"
          />
        </label>
        <div className={FIELD_CLASS}>
          <span className={FIELD_LABEL_CLASS}>周期</span>
          <div
            className="inline-flex divide-x divide-line overflow-hidden rounded-[7px] border border-line"
            role="group"
            aria-label="周期"
          >
            {PERIODS.map((item) => (
              <Toggle
                key={item.value}
                size="sm"
                pressed={period === item.value}
                onPressedChange={() => setPeriod(item.value)}
                className="h-7 rounded-none border-0 bg-bg px-3 py-1 data-[state=on]:font-semibold"
              >
                {item.label}
              </Toggle>
            ))}
          </div>
        </div>
        <label className={FIELD_CLASS}>
          <span className={FIELD_LABEL_CLASS}>起始时间</span>
          <Input
            type="date"
            value={windowStart}
            onChange={(event) => setWindowStart(event.target.value)}
            className="h-7 font-mono text-xs"
            aria-label="起始时间"
          />
        </label>
        <p
          className={cn(
            'mt-0.5 mb-2 rounded-[8px] bg-soft px-[9px] py-[5px] text-[12px] text-ink',
            STATUS_CLASS[current?.marketStatus ?? 'unavailable'],
          )}
        >
          {current
            ? `${STATUS_LABEL[current.marketStatus]} · ${current.bars.length} 根${current.lastSyncedAt ? ` · ${when(current.lastSyncedAt)} 同步` : ''}`
            : quotes.error
              ? '行情状态读取失败'
              : quotes.data
                ? '本节行情里没有这只股票'
                : '行情状态读取中…'}
        </p>
        <p className={TIP_CLASS}>改代码会同步改写正文引用与回放课件，并按新行情重新证明断言；证明不过会整体回滚。</p>
      </Section>
      <div className={ACTIONS_CLASS}>
        <Button size="xs" variant="outline" disabled={action.pending} onClick={() => void sync()}>
          {action.isPending('sync') ? '采集中…' : '去采集'}
        </Button>
        <Button
          size="xs"
          disabled={action.pending || Object.keys(patch).length === 0 || !valid}
          onClick={() => void save()}
        >
          {action.isPending('save') ? '重读中…' : '保存并重读'}
        </Button>
      </div>
      {action.error ? <Fail text={action.error} /> : null}
    </div>
  )
}
