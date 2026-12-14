'use client'

import { Alert, AlertDescription } from '@/components/ui/alert'

import { useState } from 'react'
import {
  DSL_VERSION,
  dslAnnotationBody,
  resolveClipWindow,
  type CaseStockView,
  type DslBlock,
  type FigureView,
  type SectionContentView,
  type SourceUnitView,
  type WidgetView,
} from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { bignumView, cardsView, cmpView, timelineView } from './blockView'
import { AnnotationCard } from './AnnotationCard'
import { ClipCard } from './ClipCard'
import { FigureCard } from './FigureCard'
import { ANCHOR_SPLIT, stripAnchors } from './inlineText'
import { StockAnchor } from './StockAnchor'
import { UnitAnchorCard } from './UnitAnchorCard'
import { WidgetHost } from './widgets/WidgetHost'

/**
 * 正文 DSL 渲染器（arch/06 §10：渲染在客户端现场完成，绝不存渲染后 HTML）。
 * 解析与云端复检同源（同一个 parseDsl）；散文段展开 Markdown 子集
 * （标题/列表/粗体）与 [[unit:]]/[[stock:]] 内联锚；容器块按白名单分发。
 * 版本门禁按正文的 dslVersion 走（v1 正文不渲染 v2 溯源块）。
 * 可见面零内部码：容器块正文与散文段同权解析内联锚（生产实案 2026-12：
 * sidenote/warn 正文裸渲染，教师直接看到 [[unit:su_…|…]] 原文）；
 * 标题与数据字段不走交互，锚折叠为标签文本。
 */

const BOLD_SPLIT = /\*\*(.+?)\*\*/g

export function DslRenderer({ content }: { content: SectionContentView }) {
  if (!content.body) {
    return <div className="empty">本节还没有正文产出（正文步完成后可预览）。</div>
  }
  const version = content.dslVersion ?? DSL_VERSION
  let ast
  try {
    ast = parseDsl(content.body, version)
  } catch (err) {
    return <Alert variant="destructive" className="mb-3.5">
      <AlertDescription>正文解析失败：{(err as Error).message}</AlertDescription>
    </Alert>
  }
  const unitsById = new Map(content.units.map((unit) => [unit.id, unit]))
  const stocksByCode = new Map(content.caseStocks.map((stock) => [stock.code, stock]))
  const figuresById = new Map(content.figures.map((figure) => [figure.id, figure]))
  const widgetsByCode = new Map(
    content.widgets.filter((widget) => widget.code).map((widget) => [widget.code!, widget]),
  )

  return (
    <article className="doc-body">
      {ast.segments.map((segment, index) =>
        segment.type === 'prose' ? (
          <ProseBlock
            key={`p${segment.line}-${index}`}
            text={segment.text}
            courseId={content.courseId}
            sectionId={content.sectionId}
            unitsById={unitsById}
            stocksByCode={stocksByCode}
          />
        ) : (
          <BlockView
            key={`b${segment.block.line}-${index}`}
            block={segment.block}
            version={version}
            courseId={content.courseId}
            sectionId={content.sectionId}
            unitsById={unitsById}
            stocksByCode={stocksByCode}
            figuresById={figuresById}
            widgetsByCode={widgetsByCode}
          />
        ),
      )}
    </article>
  )
}

// ---------------------------------------------------------------- 散文段

function ProseBlock({
  text,
  courseId,
  sectionId,
  unitsById,
  stocksByCode,
}: {
  text: string
  courseId: string
  sectionId: string
  unitsById: Map<string, SourceUnitView>
  stocksByCode: Map<string, CaseStockView>
}) {
  const lines = text.split('\n')
  const out: React.ReactNode[] = []
  let paragraph: string[] = []
  let list: string[] = []

  const flushParagraph = (key: string) => {
    if (paragraph.length === 0) return
    out.push(
      <p className="doc-para" key={key}>
        <AnchorText text={paragraph.join('\n')} courseId={courseId} sectionId={sectionId} unitsById={unitsById} stocksByCode={stocksByCode} />
      </p>,
    )
    paragraph = []
  }
  const flushList = (key: string) => {
    if (list.length === 0) return
    out.push(
      <ul key={key} className="doc-list">
        {list.map((item, i) => (
          <li key={i}>
            <AnchorText text={item} courseId={courseId} sectionId={sectionId} unitsById={unitsById} stocksByCode={stocksByCode} />
          </li>
        ))}
      </ul>,
    )
    list = []
  }

  lines.forEach((line, i) => {
    const trimmed = line.trim()
    const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed)
    if (heading) {
      flushParagraph(`p-${i}`)
      flushList(`l-${i}`)
      const level = heading[1]!.length
      const Tag = (['h2', 'h3', 'h4', 'h5'][level - 1] ?? 'h5') as 'h2'
      out.push(<Tag key={`h-${i}`}>{stripAnchors(heading[2] ?? '')}</Tag>)
      return
    }
    if (/^[-*]\s+/.test(trimmed)) {
      flushParagraph(`p-${i}`)
      list.push(trimmed.replace(/^[-*]\s+/, ''))
      return
    }
    if (trimmed === '') {
      flushParagraph(`p-${i}`)
      flushList(`l-${i}`)
      return
    }
    flushList(`l-${i}`)
    paragraph.push(trimmed)
  })
  flushParagraph('p-end')
  flushList('l-end')
  return <>{out}</>
}

/** 带证据锚的行内文本：[[unit:…]] 可点开证据卡——散文段与容器块正文同一份渲染。 */
function AnchorText({
  text,
  courseId,
  sectionId,
  unitsById,
  stocksByCode,
}: {
  text: string
  courseId: string
  sectionId: string
  unitsById: Map<string, SourceUnitView>
  stocksByCode: Map<string, CaseStockView>
}) {
  const [unitId, setUnitId] = useState<string | null>(null)
  const unit = unitId ? unitsById.get(unitId) : undefined
  return (
    <>
      <InlineText
        text={text}
        courseId={courseId}
        sectionId={sectionId}
        stocksByCode={stocksByCode}
        onUnit={(id) => setUnitId((cur) => (cur === id ? null : id))}
        activeUnitId={unitId}
      />
      {unitId && unit ? <UnitAnchorCard unit={unit} courseId={courseId} onClose={() => setUnitId(null)} /> : null}
      {unitId && !unit ? (
        <Alert variant="destructive" className="mb-3.5">
          <AlertDescription>证据单元 {unitId} 不在本节引用清单内</AlertDescription>
        </Alert>
      ) : null}
    </>
  )
}

function InlineText({
  text,
  courseId,
  sectionId,
  stocksByCode,
  onUnit,
  activeUnitId,
}: {
  text: string
  courseId: string
  sectionId: string
  stocksByCode: Map<string, CaseStockView>
  onUnit?: (unitId: string) => void
  activeUnitId?: string | null
}) {
  const parts: React.ReactNode[] = []
  let last = 0
  let key = 0
  for (const match of text.matchAll(ANCHOR_SPLIT)) {
    const index = match.index ?? 0
    if (index > last) parts.push(<Bold key={key++} text={text.slice(last, index)} />)
    const kind = match[1] as 'unit' | 'stock'
    const ref = match[2]!
    const label = match[3]!.trim()
    if (kind === 'unit') {
      const active = activeUnitId === ref
      parts.push(
        <button
          key={key++}
          type="button"
          className={`unit-anchor${active ? ' on' : ''}`}
          onClick={() => onUnit?.(ref)}
          title="查看原始素材证据"
        >
          {label}
        </button>,
      )
    } else {
      parts.push(
        <StockAnchor key={key++} code={ref} label={label} courseId={courseId} sectionId={sectionId} stock={stocksByCode.get(ref)} />,
      )
    }
    last = index + match[0].length
  }
  if (last < text.length) parts.push(<Bold key={key++} text={text.slice(last)} />)
  return <>{parts}</>
}

function Bold({ text }: { text: string }) {
  const parts: React.ReactNode[] = []
  let last = 0
  let key = 0
  for (const match of text.matchAll(BOLD_SPLIT)) {
    const index = match.index ?? 0
    if (index > last) parts.push(text.slice(last, index))
    parts.push(<b key={key++}>{match[1]}</b>)
    last = index + match[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return <>{parts}</>
}

// ---------------------------------------------------------------- 容器块

function BlockView({
  block,
  version,
  courseId,
  sectionId,
  unitsById,
  stocksByCode,
  figuresById,
  widgetsByCode,
}: {
  block: DslBlock
  version: number
  courseId: string
  sectionId: string
  unitsById: Map<string, SourceUnitView>
  stocksByCode: Map<string, CaseStockView>
  figuresById: Map<string, FigureView>
  widgetsByCode: Map<string, WidgetView>
}) {
  const anchors = { courseId, sectionId, unitsById, stocksByCode }
  switch (block.directive) {
    case 'think':
      return (
        <details className="doc-think">
          <summary>{block.attrs.title ?? '想一想'}</summary>
          <p><AnchorText text={block.body} {...anchors} /></p>
        </details>
      )
    case 'sidenote':
      return (
        <aside className="doc-note">
          <b>{block.attrs.title}</b>
          <AnchorText text={block.body} {...anchors} />
        </aside>
      )
    case 'warn':
      return (
        <div className={`doc-warn warn-${block.attrs.variant ?? 'risk'}`}>
          <b>{block.attrs.title || '注意'}</b>
          <AnchorText text={block.body} {...anchors} />
        </div>
      )
    case 'board':
      return (
        <div className="doc-board">
          <div className="bh">
            <span>板书</span>
            <span>{block.attrs.unitId ? '依据素材单元' : ''}</span>
          </div>
          <blockquote><AnchorText text={block.body} {...anchors} /></blockquote>
        </div>
      )
    case 'cards': {
      const items = cardsView(block.body)
      if (!items) return <UnknownBlock block={block} />
      return (
        <div className="doc-cards">
          {items.map((item, i) => (
            <div key={i}>
              <b>{stripAnchors(item.title)}</b>
              {item.desc ? <span>{stripAnchors(item.desc)}</span> : null}
            </div>
          ))}
        </div>
      )
    }
    case 'bignum': {
      const items = bignumView(block.body)
      if (!items) return <UnknownBlock block={block} />
      return (
        <div className="doc-bignum">
          {items.map((item, i) => (
            <div key={i}>
              <b>{stripAnchors(item.value)}</b>
              <span>{stripAnchors(item.caption)}</span>
            </div>
          ))}
        </div>
      )
    }
    case 'cmp': {
      const data = cmpView(block.body)
      if (!data) return <UnknownBlock block={block} />
      const column = (side: { head: string; items: string[] }, key: string) => (
        <div key={key}>
          <b>{stripAnchors(side.head)}</b>
          <ul>
            {side.items.map((point, i) => (
              <li key={i}>{stripAnchors(point)}</li>
            ))}
          </ul>
        </div>
      )
      return (
        <>
          {data.title ? <p className="doc-para">{stripAnchors(data.title)}</p> : null}
          <div className="doc-cmp">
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
        <div className="doc-timeline">
          {events.map((event, i) => (
            <div key={i}>
              <span className="mono">{event.date}</span>
              <b>{stripAnchors(event.title)}</b>
              {event.desc ? <span>{stripAnchors(event.desc)}</span> : null}
            </div>
          ))}
        </div>
      )
    }
    case 'figure': {
      const figure = figuresById.get(block.attrs.figureId ?? '')
      if (!figure) {
        return <Alert variant="destructive" className="mb-3.5">
      <AlertDescription>图示 {block.attrs.figureId} 不在本节图示集内</AlertDescription>
    </Alert>
      }
      return <FigureCard figure={figure} />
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
      return <WidgetHost widget={widget} figures={figuresById} />
    }
    default:
      return <UnknownBlock block={block} />
  }
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

function UnknownBlock({ block }: { block: DslBlock }) {
  return (
    <Alert className="mb-3.5">
      <AlertDescription>
        未支持的容器块 {`:::${block.directive}`}（不在本版 DSL 白名单）——原文：
        <pre>{block.body}</pre>
      </AlertDescription>
    </Alert>
  )
}
