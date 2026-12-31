'use client'

import type { ReactNode } from 'react'
import {
  dslAnnotationBody,
  dslLabAttrs,
  normalizeArtifactKey,
  parseJsonLenient,
  resolveClipWindow,
  type CaseStockView,
  type DslBlock,
  type FigureView,
  type SourceUnitView,
  type WidgetView,
} from '@trend-suite/contracts'
import { stripInline } from '@trend-suite/dsl'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { WidgetHost } from '@trend-suite/widgets'
import { bignumView, cardsView, cmpView, timelineView } from './blockView'
import { AnnotationCard } from './AnnotationCard'
import { ClipCard } from './ClipCard'
import { FigureCard } from './FigureCard'
import { AnchorText } from './DocProse'
import { EditableSeg } from './EditableSeg'
import type { DslEditChrome } from './DslRenderer'
import {
  DOC_BIGNUM_CAPTION_CLASS,
  DOC_BIGNUM_CLASS,
  DOC_BIGNUM_ITEM_CLASS,
  DOC_BIGNUM_VALUE_CLASS,
  DOC_BOARD_CLASS,
  DOC_BOARD_HEAD_CLASS,
  DOC_BOARD_QUOTE_CLASS,
  DOC_CARDS_CLASS,
  DOC_CARDS_DESC_CLASS,
  DOC_CARDS_ITEM_CLASS,
  DOC_CARDS_TITLE_CLASS,
  DOC_CMP_CLASS,
  DOC_CMP_COLUMN_CLASS,
  DOC_CMP_HEAD_CLASS,
  DOC_CMP_LIST_CLASS,
  DOC_NOTE_CLASS,
  DOC_NOTE_TITLE_CLASS,
  DOC_PARA_CLASS,
  DOC_THINK_BODY_CLASS,
  DOC_THINK_CLASS,
  DOC_THINK_SUMMARY_CLASS,
  DOC_TIMELINE_CLASS,
  DOC_TIMELINE_DATE_CLASS,
  DOC_TIMELINE_ITEM_CLASS,
  DOC_TIMELINE_TITLE_CLASS,
  DOC_WARN_CLASS,
  DOC_WARN_TITLE_CLASS,
  DOC_WARN_VARIANT_CLASS,
} from './docClasses'

/**
 * 容器块分发（arch/06 §10）：按白名单把 :::think / sidenote / warn / board / cards /
 * bignum / cmp / timeline / figure / clip / annotation / replay / lab 摆成组件；
 * 版本门禁按正文的 dslVersion 走（v1 正文不渲染 v2 溯源块）。可见面零内部码：
 * 容器块正文与散文段同权解析内联锚。
 */

export function BlockView({
  block,
  version,
  courseId,
  sectionId,
  unitsById,
  stocksByCode,
  figuresById,
  widgetsByCode,
  artifactsByKey,
  edit,
}: {
  block: DslBlock
  version: number
  courseId: string
  sectionId: string
  unitsById: Map<string, SourceUnitView>
  stocksByCode: Map<string, CaseStockView>
  figuresById: Map<string, FigureView>
  widgetsByCode: Map<string, WidgetView>
  artifactsByKey: Map<string, WidgetView>
  edit?: DslEditChrome | undefined
}) {
  const anchors = { courseId, sectionId, unitsById, stocksByCode }
  /** 图示 / 回放块在编辑模式下带角标（容器块不可手改，专用操作走检查器）。 */
  const editable = (kind: 'figure' | 'replay', label: string, node: ReactNode) =>
    edit ? (
      <EditableSeg line={block.line} kind={kind} label={label} edit={edit}>
        {node}
      </EditableSeg>
    ) : (
      node
    )
  switch (block.directive) {
    case 'think':
      return (
        <details className={DOC_THINK_CLASS}>
          <summary className={DOC_THINK_SUMMARY_CLASS}>{block.attrs.title ?? '想一想'}</summary>
          <p className={DOC_THINK_BODY_CLASS}>
            <AnchorText text={block.body} {...anchors} />
          </p>
        </details>
      )
    case 'sidenote':
      return (
        <aside className={DOC_NOTE_CLASS}>
          <b className={DOC_NOTE_TITLE_CLASS}>{block.attrs.title}</b>
          <AnchorText text={block.body} {...anchors} />
        </aside>
      )
    case 'warn':
      return (
        <div className={cn(DOC_WARN_CLASS, DOC_WARN_VARIANT_CLASS[block.attrs.variant ?? 'risk'])}>
          <b className={DOC_WARN_TITLE_CLASS}>{block.attrs.title || '注意'}</b>
          <AnchorText text={block.body} {...anchors} />
        </div>
      )
    case 'board':
      return (
        <div className={DOC_BOARD_CLASS}>
          <div className={DOC_BOARD_HEAD_CLASS}>
            <span>板书</span>
            <span>{block.attrs.unitId ? '依据素材单元' : ''}</span>
          </div>
          <blockquote className={DOC_BOARD_QUOTE_CLASS}>
            <AnchorText text={block.body} {...anchors} />
          </blockquote>
        </div>
      )
    case 'cards': {
      const items = cardsView(block.body)
      if (!items) return <UnknownBlock block={block} />
      return (
        <div className={DOC_CARDS_CLASS}>
          {items.map((item, i) => (
            <div className={DOC_CARDS_ITEM_CLASS} key={i}>
              <b className={DOC_CARDS_TITLE_CLASS}>{stripInline(item.title)}</b>
              {item.desc ? <span className={DOC_CARDS_DESC_CLASS}>{stripInline(item.desc)}</span> : null}
            </div>
          ))}
        </div>
      )
    }
    case 'bignum': {
      const items = bignumView(block.body)
      if (!items) return <UnknownBlock block={block} />
      return (
        <div className={DOC_BIGNUM_CLASS}>
          {items.map((item, i) => (
            <div className={DOC_BIGNUM_ITEM_CLASS} key={i}>
              <b className={DOC_BIGNUM_VALUE_CLASS}>{stripInline(item.value)}</b>
              <span className={DOC_BIGNUM_CAPTION_CLASS}>{stripInline(item.caption)}</span>
            </div>
          ))}
        </div>
      )
    }
    case 'cmp': {
      const data = cmpView(block.body)
      if (!data) return <UnknownBlock block={block} />
      const column = (side: { head: string; items: string[] }, key: string) => (
        <div className={DOC_CMP_COLUMN_CLASS} key={key}>
          <b className={DOC_CMP_HEAD_CLASS}>{stripInline(side.head)}</b>
          <ul className={DOC_CMP_LIST_CLASS}>
            {side.items.map((point, i) => (
              <li key={i}>{stripInline(point)}</li>
            ))}
          </ul>
        </div>
      )
      return (
        <>
          {data.title ? <p className={DOC_PARA_CLASS}>{stripInline(data.title)}</p> : null}
          <div className={DOC_CMP_CLASS}>
            {column(data.left, 'left')}
            {column(data.right, 'right')}
          </div>
        </>
      )
    }
    case 'timeline': {
      const events = timelineView(block.body)
      if (!events) return <UnknownBlock block={block} />
      return (
        <div className={DOC_TIMELINE_CLASS}>
          {events.map((event, i) => (
            <div className={DOC_TIMELINE_ITEM_CLASS} key={i}>
              <span className={DOC_TIMELINE_DATE_CLASS}>{event.date}</span>
              <b className={DOC_TIMELINE_TITLE_CLASS}>{event.title}</b>
              {event.desc ? <span>{event.desc}</span> : null}
            </div>
          ))}
        </div>
      )
    }
    case 'figure': {
      const figure = figuresById.get(block.attrs.figureId ?? '')
      if (!figure) {
        return (
          <Alert variant="destructive" className="mb-3.5">
            <AlertDescription>图示 {block.attrs.figureId} 不在本节图示集内</AlertDescription>
          </Alert>
        )
      }
      return editable('figure', '图', <FigureCard figure={figure} />)
    }
    case 'clip': {
      const unit = unitsById.get(block.attrs.unitId ?? '')
      const window = resolveClipWindow(block.attrs, unit)
      return (
        <ClipCard
          assetId={block.attrs.assetId ?? ''}
          from={window ? window.fromMs / 1000 : Number(block.attrs.from)}
          to={window ? window.toMs / 1000 : Number(block.attrs.to)}
          caption={block.attrs.caption ?? '片段'}
          unit={unit}
        />
      )
    }
    case 'annotation': {
      if (version < 2) return <UnknownBlock block={block} />
      const parsed = dslAnnotationBody.safeParse(parseJson(block.body))
      if (!parsed.success) return <UnknownBlock block={block} />
      return (
        <AnnotationCard
          body={parsed.data}
          kind={block.attrs.kind ?? ''}
          unitId={block.attrs.unitId ?? ''}
          atMs={Number(block.attrs.atMs ?? 0)}
          code={block.attrs.code ?? ''}
        />
      )
    }
    case 'replay': {
      if (version < 2) return <UnknownBlock block={block} />
      const code = block.attrs.code ?? ''
      const widget = widgetsByCode.get(code)
      if (!widget) {
        return (
          <Alert variant="destructive" className="mb-3.5">
            <AlertDescription>本节没有 code={code} 的回放课件（正文 :::replay 只认已落库的唯一课件）。</AlertDescription>
          </Alert>
        )
      }
      return editable('replay', 'K 线', <WidgetHost widget={widget} figures={figuresById} />)
    }
    case 'lab': {
      if (version < 3) return <UnknownBlock block={block} />
      const parsed = dslLabAttrs.safeParse({
        key: block.attrs.key,
        ...(block.attrs.caption !== undefined ? { caption: block.attrs.caption } : {}),
      })
      if (!parsed.success) return <UnknownBlock block={block} />
      const widget = artifactsByKey.get(normalizeArtifactKey(parsed.data.key))
      if (!widget) {
        return (
          <Alert variant="destructive" className="mb-3.5">
            <AlertDescription>本节没有 key={parsed.data.key} 的互动实验（正文 :::lab 只认已落库的 interactive-artifact）。</AlertDescription>
          </Alert>
        )
      }
      const title = parsed.data.caption ?? (widget.spec.type === 'interactive-artifact' ? widget.spec.title : '互动实验')
      return (
        <div className="widget-lab">
          <div className="widget-lab-head">
            <b>{title}</b>
          </div>
          <div className="widget-lab-body">
            <WidgetHost widget={widget} figures={figuresById} frameless />
          </div>
        </div>
      )
    }
    default:
      return <UnknownBlock block={block} />
  }
}

function parseJson(body: string): unknown {
  try {
    // 与服务端校验器同一个宽松解析（contracts）：尾逗号等无害笔误两边都认。
    return parseJsonLenient(body)
  } catch {
    return null
  }
}

export function UnknownBlock({ block }: { block: DslBlock }) {
  return (
    <Alert className="mb-3.5">
      <AlertDescription>
        未支持的容器块 {`:::${block.directive}`}（不在本版 DSL 白名单）——原文：
        <pre>{block.body}</pre>
      </AlertDescription>
    </Alert>
  )
}
