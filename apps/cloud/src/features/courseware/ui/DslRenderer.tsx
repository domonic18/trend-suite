'use client'

import { Alert, AlertDescription } from '@/components/ui/alert'

import { Fragment, useState, type CSSProperties, type ReactNode } from 'react'
import {
  DSL_VERSION,
  dslAnnotationBody,
  dslLabAttrs,
  normalizeArtifactKey,
  parseJsonLenient,
  resolveClipWindow,
  type CaseStockView,
  type DslAlign,
  type DslBlock,
  type FigureView,
  type SectionContentView,
  type SourceUnitView,
  type WidgetView,
} from '@trend-suite/contracts'
import { parseDsl, parseInline, parseProse, stripAnchors, stripInline, type InlineToken, type SpanAttrs } from '@trend-suite/dsl'
import { bignumView, cardsView, cmpView, timelineView } from './blockView'
import { AnnotationCard } from './AnnotationCard'
import { ClipCard } from './ClipCard'
import { FigureCard } from './FigureCard'
import { StockAnchor } from './StockAnchor'
import { UnitAnchorCard } from './UnitAnchorCard'
import { WidgetHost } from '@trend-suite/widgets'

/**
 * 正文 DSL 渲染器（arch/06 §10：渲染在客户端现场完成，绝不存渲染后 HTML）。
 * 解析与云端复检同源（同一个 parseDsl）；散文段展开 Markdown 子集
 * （标题/段落/无序与有序列表/任务列表/引用/表格/粗斜体与行内代码，
 * 节点解析在 packages/dsl 的 prose-blocks.ts 纯函数里）与 [[unit:]]/[[stock:]] 内联锚；
 * 容器块按白名单分发。
 * 版本门禁按正文的 dslVersion 走（v1 正文不渲染 v2 溯源块）。
 * 可见面零内部码：容器块正文与散文段同权解析内联锚（生产实案 2026-12：
 * sidenote/warn 正文裸渲染，教师直接看到 [[unit:su_…|…]] 原文）；
 * 标题与数据字段不走交互，锚折叠为标签文本。
 * 编辑模式（T17，可选 `edit`）：散文段可点选、选中段由外部替换渲染（原位源码编辑框）；
 * 图示 / 回放块带角标供检查器定位——只包一层壳，不改任何只读渲染。
 */

/** 编辑器挂进渲染器的插口：选段 / 选中段替换渲染；类型留在 courseware，实现由 production 注入。 */
export type DslEditChrome = {
  selectedKey: string | null
  onSelect: (target: { kind: 'prose' | 'figure' | 'replay'; line: number }) => void
  renderSegment?: (segment: { line: number; text: string }) => ReactNode
}

const EDITABLE_TARGETS = 'button, a, input, textarea, select, [role="button"]'

function EditableSeg({
  line,
  kind,
  label,
  edit,
  children,
}: {
  line: number
  kind: 'prose' | 'figure' | 'replay'
  label?: string
  edit: DslEditChrome
  children: ReactNode
}) {
  const key = `${kind}-${line}`
  const selected = edit.selectedKey === key
  return (
    <div
      className={`doc-seg editable${selected ? ' selected' : ''}`}
      data-line={line}
      data-kind={kind}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest(EDITABLE_TARGETS)) return
        edit.onSelect({ kind, line })
      }}
    >
      {label ? <span className="ed-badge">{label}</span> : null}
      {children}
    </div>
  )
}

export function DslRenderer({
  content,
  edit,
}: {
  content: SectionContentView
  edit?: DslEditChrome | undefined
}) {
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
    content.widgets.filter((widget) => widget.type === 'bar-replay-decision' && widget.code).map((widget) => [widget.code!, widget]),
  )
  const artifactsByKey = new Map(
    content.widgets
      .filter((widget) => widget.type === 'interactive-artifact' && widget.code)
      .map((widget) => [normalizeArtifactKey(widget.code!), widget]),
  )

  const proseOf = (segment: { line: number; text: string }, index: number) => {
    const node = (
      <ProseBlock
        key={`p${segment.line}-${index}`}
        text={segment.text}
        courseId={content.courseId}
        sectionId={content.sectionId}
        unitsById={unitsById}
        stocksByCode={stocksByCode}
      />
    )
    if (!edit) return node
    const replaced = edit.renderSegment?.(segment)
    return (
      <EditableSeg key={`p${segment.line}-${index}`} line={segment.line} kind="prose" edit={edit}>
        {replaced ?? node}
      </EditableSeg>
    )
  }

  return (
    <article className="doc-body">
      {ast.segments.map((segment, index) =>
        segment.type === 'prose' ? (
          proseOf(segment, index)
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
            artifactsByKey={artifactsByKey}
            edit={edit}
          />
        ),
      )}
    </article>
  )
}

// ---------------------------------------------------------------- 散文段

export function ProseBlock({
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
  const anchors = { courseId, sectionId, unitsById, stocksByCode }
  return (
    <>
      {parseProse(text).map((node, index) => {
        switch (node.type) {
          case 'heading': {
            const Tag = (['h2', 'h3', 'h4', 'h5'][node.level - 1] ?? 'h5') as 'h2'
            return (
              <Tag key={index} style={alignStyle(node.align)}>
                <PlainInline text={node.text} />
              </Tag>
            )
          }
          case 'paragraph':
            return (
              <p className="doc-para" key={index} style={alignStyle(node.align)}>
                <AnchorText text={node.text} {...anchors} />
              </p>
            )
          case 'quote':
            return (
              <blockquote className="doc-quote" key={index}>
                <AnchorText text={node.text} {...anchors} />
              </blockquote>
            )
          case 'list': {
            const Tag = node.ordered ? 'ol' : 'ul'
            return (
              <Tag key={index} className={node.ordered ? 'doc-list ordered' : 'doc-list'}>
                {node.items.map((item, i) => (
                  <li key={i} className={item.checked === null ? undefined : 'doc-task'}>
                    {item.checked === null ? null : (
                      <input type="checkbox" checked={item.checked} readOnly tabIndex={-1} aria-label={item.checked ? '已完成' : '未完成'} />
                    )}
                    <AnchorText text={item.text} {...anchors} />
                  </li>
                ))}
              </Tag>
            )
          }
          case 'table':
            return (
              <div className="doc-table-wrap" key={index}>
                <table className="doc-table">
                  <thead>
                    <tr>
                      {node.header.map((cell, i) => (
                        <th key={i} style={node.align[i] ? { textAlign: node.align[i]! } : undefined}>
                          <PlainInline text={cell} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {node.rows.map((row, r) => (
                      <tr key={r}>
                        {row.map((cell, c) => (
                          <td key={c} style={node.align[c] ? { textAlign: node.align[c]! } : undefined}>
                            <AnchorText text={cell} {...anchors} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
        }
      })}
    </>
  )
}

/** 段落属性行 `{align=…}` → textAlign（arch/06 §2.0，编辑器专用扩展）。 */
function alignStyle(align: DslAlign | undefined): CSSProperties | undefined {
  return align ? { textAlign: align } : undefined
}

/** 单段实时预览（编辑框下方）：与本节同一份 units / 案例股渲染锚，样式所见即所得。 */
export function ProsePreview({ text, content }: { text: string; content: SectionContentView }) {
  return (
    <div className="doc-body ed-preview">
      <ProseBlock
        text={text}
        courseId={content.courseId}
        sectionId={content.sectionId}
        unitsById={new Map(content.units.map((unit) => [unit.id, unit]))}
        stocksByCode={new Map(content.caseStocks.map((stock) => [stock.code, stock]))}
      />
    </div>
  )
}

function emphasisNode(token: Extract<InlineToken, { type: 'text' | 'bold' | 'italic' | 'code' }>): ReactNode {
  switch (token.type) {
    case 'text':
      return token.text
    case 'bold':
      return <b>{token.text}</b>
    case 'italic':
      return <i>{token.text}</i>
    case 'code':
      return <code className="doc-code">{token.text}</code>
  }
}

function spanClassName(attrs: SpanAttrs): string {
  return [
    'doc-span',
    attrs.c ? `doc-span-c-${attrs.c}` : '',
    attrs.s ? `doc-span-s-${attrs.s}` : '',
    attrs.u ? 'doc-span-u' : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** 不走交互的行内文本（标题 / 表头）：锚折叠为标签，样式标记与粗斜体照常呈现。 */
function PlainInline({ text }: { text: string }) {
  return (
    <>
      {parseInline(stripAnchors(text)).map((token, key) => (
        <InlineTokenView key={key} token={token} />
      ))}
    </>
  )
}

function InlineTokenView({ token }: { token: InlineToken }) {
  switch (token.type) {
    case 'text':
    case 'bold':
    case 'italic':
    case 'code':
      return emphasisNode(token)
    case 'span':
      return (
        <span className={spanClassName(token.attrs)}>
          {token.children.map((child, key) => (
            <InlineTokenView key={key} token={child} />
          ))}
        </span>
      )
    case 'anchor':
      return token.label
  }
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
  const ctx: InlineContext = { courseId, sectionId, stocksByCode, onUnit, activeUnitId }
  return (
    <>
      {parseInline(text).map((token, key) => (
        <Fragment key={key}>{inlineNode(token, ctx)}</Fragment>
      ))}
    </>
  )
}

type InlineContext = {
  courseId: string
  sectionId: string
  stocksByCode: Map<string, CaseStockView>
  onUnit?: ((unitId: string) => void) | undefined
  activeUnitId?: string | null | undefined
}

function inlineNode(token: InlineToken, ctx: InlineContext): ReactNode {
  switch (token.type) {
    case 'text':
    case 'bold':
    case 'italic':
    case 'code':
      return emphasisNode(token)
    case 'span':
      return (
        <span className={spanClassName(token.attrs)}>
          {token.children.map((child, key) => (
            <Fragment key={key}>{inlineNode(child, ctx)}</Fragment>
          ))}
        </span>
      )
    case 'anchor':
      if (token.kind === 'unit') {
        const active = ctx.activeUnitId === token.ref
        return (
          <button
            type="button"
            className={`unit-anchor${active ? ' on' : ''}`}
            onClick={() => ctx.onUnit?.(token.ref)}
            title="查看原始素材证据"
          >
            {token.label}
          </button>
        )
      }
      return (
        <StockAnchor
          code={token.ref}
          label={token.label}
          courseId={ctx.courseId}
          sectionId={ctx.sectionId}
          stock={ctx.stocksByCode.get(token.ref)}
        />
      )
  }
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
              <b>{stripInline(item.title)}</b>
              {item.desc ? <span>{stripInline(item.desc)}</span> : null}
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
              <b>{stripInline(item.value)}</b>
              <span>{stripInline(item.caption)}</span>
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
          <b>{stripInline(side.head)}</b>
          <ul>
            {side.items.map((point, i) => (
              <li key={i}>{stripInline(point)}</li>
            ))}
          </ul>
        </div>
      )
      return (
        <>
          {data.title ? <p className="doc-para">{stripInline(data.title)}</p> : null}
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
              <b>{stripInline(event.title)}</b>
              {event.desc ? <span>{stripInline(event.desc)}</span> : null}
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
        <div className="widget-lab doc-lab">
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
