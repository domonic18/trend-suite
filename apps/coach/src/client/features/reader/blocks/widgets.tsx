import React from 'react'
import { dslLabAttrs, normalizeArtifactKey } from '@trend-suite/contracts'
import { WidgetHost } from '@trend-suite/widgets'
import { SimpleBlock } from './SimpleBlock.js'
import { directiveFallbackTitle } from './titles.js'
import type { BlockProps } from './types.js'

/** 逐根回放：正文 `:::replay code=…` 命中的回放课件内联渲染，没命中就退回提示块。 */
export function ReplayBlock({ block, context }: BlockProps): React.ReactElement {
  const { replayByCode, figuresById, t } = context
  const widget = block.attrs.code === undefined ? undefined : replayByCode.get(block.attrs.code)
  if (widget !== undefined) return <WidgetHost widget={widget} figures={figuresById} />
  return <SimpleBlock block={block} title={directiveFallbackTitle(block, t)} />
}

/** 互动实验：v3 起可用；按归一化 key 找到课件才内联，找不到给「实验不可用」占位。 */
export function LabBlock({ block, context }: BlockProps): React.ReactElement {
  const { t, version, labByKey, figuresById } = context
  if (version < 3) {
    return <SimpleBlock block={{ ...block, body: '' }} title={directiveFallbackTitle(block, t)} />
  }
  const parsed = dslLabAttrs.safeParse({
    key: block.attrs.key,
    ...(block.attrs.caption !== undefined ? { caption: block.attrs.caption } : {}),
  })
  const widget = parsed.success ? labByKey.get(normalizeArtifactKey(parsed.data.key)) : undefined
  if (!parsed.success || widget === undefined) {
    return <SimpleBlock block={{ ...block, body: '' }} title={block.attrs.caption ?? t('block.labMissing')} />
  }
  const title =
    (parsed.data.caption ?? (widget.spec.type === 'interactive-artifact' ? widget.spec.title : '')) ||
    t('block.lab')
  return (
    <div className="widget-lab tc-lab">
      <div className="widget-lab-head">
        <b>{title}</b>
      </div>
      <div className="widget-lab-body">
        <WidgetHost widget={widget} figures={figuresById} frameless />
      </div>
    </div>
  )
}
