'use client'

import type { MediaAssetView, ProcessingStep } from '@trend-suite/contracts'
import { cn } from '@/lib/utils'
import { STEP_LABELS, STEP_ORDER } from './processing'

/**
 * 加工步进条（原型 teacher-material 的 .pipe）：
 * 已完成的阶段标 done，当前阶段标 cur，未到的等待。
 */
export function ProcessingSteps(props: {
  asset: MediaAssetView
  /** 当前阶段的细分说明（如「已出 79 段」）。 */
  detail?: string | null
}) {
  const currentIndex = STEP_ORDER.indexOf(props.asset.processStep as ProcessingStep)
  const failed = props.asset.jobStatus === 'failed' || props.asset.status === 'failed'

  return (
    <div className="grid grid-cols-3 gap-[7px] md:grid-cols-6">
      {STEP_ORDER.map((step, index) => {
        // 就绪是终态成功，不该显示成「进行中」的警示色。
        const settled = currentIndex === index && step === 'done' && !failed
        const done = currentIndex > index || settled
        const cur = currentIndex === index && !done
        const label = STEP_LABELS[step]
        const note =
          step === props.asset.processStep ? (props.detail ?? props.asset.processMessage) : null
        const sub =
          step === 'uploaded' && props.asset.byteSize !== null
            ? `${(props.asset.byteSize / 1024 ** 3).toFixed(2)} GiB`
            : (note ?? '')
        return (
          <div
            key={step}
            className={cn(
              'rounded-lg border border-line bg-bg px-2.5 py-2 text-[11.5px] text-mut',
              done && 'border-success/35 bg-success-soft',
              cur && 'border-warn/40 bg-warn-soft',
            )}
          >
            <b className={cn('mb-0.5 block text-xs text-ink', done && 'text-success', cur && 'text-warn')}>{label}</b>
            <span>{sub}</span>
          </div>
        )
      })}
    </div>
  )
}
