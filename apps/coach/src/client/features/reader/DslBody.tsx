import React from 'react'
import { dslLabAttrs, normalizeArtifactKey, parseJsonLenient } from '@trend-suite/contracts'
import type { DslAlign, DslAst, DslBlock, StudentClip, StudentFigure, WidgetView } from '@trend-suite/contracts'
import { parseDsl, parseInline, parseProse, type InlineToken, type SpanAttrs } from '@trend-suite/dsl'
import { WidgetHost, type WidgetFigure } from '@trend-suite/widgets'
import { countHeadings, headingId } from './headings.js'
import type { Translate } from '../../lib/errors.js'
import { labWidgetsByKey, replayWidgetsByCode, widgetFiguresOf } from '../../lib/widgets.js'

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function alignStyle(align: DslAlign | undefined): React.CSSProperties | undefined {
  return align ? { textAlign: align } : undefined
}

function spanClassName(attrs: SpanAttrs): string {
  return [
    'tc-span',
    attrs.c ? `tc-span-c-${attrs.c}` : '',
    attrs.s ? `tc-span-s-${attrs.s}` : '',
    attrs.u ? 'tc-span-u' : '',
  ]
    .filter(Boolean)
    .join(' ')
}

function emphasis(token: Extract<InlineToken, { type: 'text' | 'bold' | 'italic' | 'code' }>): React.ReactNode {
  switch (token.type) {
    case 'text':
      return token.text
    case 'bold':
      return <strong>{token.text}</strong>
    case 'italic':
      return <em>{token.text}</em>
    case 'code':
      return <code>{token.text}</code>
  }
}

function inlineNode(
  token: InlineToken,
  key: React.Key,
  activeSegmentId: string | undefined,
): React.ReactNode {
  switch (token.type) {
    case 'text':
    case 'bold':
    case 'italic':
    case 'code':
      return <React.Fragment key={key}>{emphasis(token)}</React.Fragment>
    case 'span':
      return (
        <span key={key} className={spanClassName(token.attrs)}>
          {token.children.map((child, index) => inlineNode(child, index, activeSegmentId))}
        </span>
      )
    case 'anchor': {
      const active = token.kind === 'unit' && token.ref === activeSegmentId
      return (
        <span
          key={key}
          className={`tc-anchor${active ? ' tc-anchorOn' : ''}`}
          data-anchor-kind={token.kind}
          {...(active ? { 'data-anchor-active': 'true' } : {})}
        >
          {token.label}
        </span>
      )
    }
  }
}

/** `[[unit:...|标签]]` / `[[stock:...|名称]]` 只露可读标签，不露出内部 id（与正文块同源解析）。 */
export function inlineText(text: string, activeSegmentId?: string): React.ReactNode[] {
  return parseInline(text).map((token, index) => inlineNode(token, index, activeSegmentId))
}

/** 渲染散文段的 Markdown 子集（共享解析器 @trend-suite/dsl 的 parseProse）；DSL 容器块由 DslBody 映射。 */
export function Prose({
  text,
  headingStart = 0,
  activeSegmentId,
  headingIds = true,
}: {
  text: string
  /** 本段第一个标题在整节里的序号（id 与右栏大纲共用）。 */
  headingStart?: number
  activeSegmentId?: string | undefined
  /** 阅读区大纲依赖 `tc-h-N` 锚点；对话面板等复用处关闭以免 id 撞车。 */
  headingIds?: boolean
}): React.ReactElement {
  let headingCursor = headingStart
  return (
    <>
      {parseProse(text).map((node, index) => {
        switch (node.type) {
          case 'heading': {
            const level = Math.min(4, Math.max(1, node.level))
            const Tag = (['h2', 'h3', 'h4', 'h5'] as const)[level - 1]!
            const id = headingIds ? headingId(headingCursor) : undefined
            headingCursor += 1
            return (
              <Tag key={index} {...(id === undefined ? {} : { id })} style={alignStyle(node.align)}>
                {inlineText(node.text, activeSegmentId)}
              </Tag>
            )
          }
          case 'paragraph':
            return (
              <p key={index} style={alignStyle(node.align)}>
                {inlineText(node.text, activeSegmentId)}
              </p>
            )
          case 'quote':
            return <blockquote key={index}>{inlineText(node.text, activeSegmentId)}</blockquote>
          case 'list': {
            const Tag = node.ordered ? 'ol' : 'ul'
            return (
              <Tag key={index}>
                {node.items.map((item, itemIndex) => (
                  <li key={itemIndex} className={item.checked === null ? undefined : 'tc-task'}>
                    {item.checked === null ? null : (
                      <input
                        type="checkbox"
                        checked={item.checked}
                        readOnly
                        tabIndex={-1}
                        aria-label={item.checked ? '已完成' : '未完成'}
                      />
                    )}
                    {inlineText(item.text, activeSegmentId)}
                  </li>
                ))}
              </Tag>
            )
          }
          case 'table':
            return (
              <div className="tc-tableWrap" key={index}>
                <table className="tc-table">
                  <thead>
                    <tr>
                      {node.header.map((cell, cellIndex) => (
                        <th key={cellIndex} style={alignStyle(node.align[cellIndex] ?? undefined)}>
                          {inlineText(cell, activeSegmentId)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {node.rows.map((row, rowIndex) => (
                      <tr key={rowIndex}>
                        {row.map((cell, cellIndex) => (
                          <td key={cellIndex} style={alignStyle(node.align[cellIndex] ?? undefined)}>
                            {inlineText(cell, activeSegmentId)}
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

function JSONBody(block: DslBlock): Record<string, unknown> | undefined {
  try {
    return objectOf(parseJsonLenient(block.body))
  } catch {
    return undefined
  }
}

function Cards({ block, t }: { block: DslBlock; t: Translate }): React.ReactElement {
  const items = arrayOf(JSONBody(block)?.items).map(objectOf).filter((item) => item !== undefined)
  if (items.length === 0) return <SimpleBlock block={block} title={block.attrs.title ?? t('block.cards')} />
  return (
    <div className="tc-directive tc-directiveCards">
      {block.attrs.title ? <p className="tc-directiveTitle">{block.attrs.title}</p> : null}
      <div className="tc-cardsMini">
        {items.map((item, index) => (
          <div className="tc-miniCard" key={index}>
            <b>{str(item?.title) || str(item?.t) || str(item?.num) || `${index + 1}`}</b>
            <span>{str(item?.desc) || str(item?.d)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function BigNumbers({ block, t }: { block: DslBlock; t: Translate }): React.ReactElement {
  const items = arrayOf(JSONBody(block)?.items).map(objectOf).filter((item) => item !== undefined)
  if (items.length === 0) return <SimpleBlock block={block} title={block.attrs.title ?? t('block.bignum')} />
  return (
    <div className="tc-directive tc-directiveBignum">
      {block.attrs.title ? <p className="tc-directiveTitle">{block.attrs.title}</p> : null}
      <div className="tc-bignumGrid">
        {items.map((item, index) => (
          <div className="tc-bignumItem" key={index}>
            <b>{str(item?.value)}</b>
            <span>
              {str(item?.label)}
              {item?.note ? ` · ${str(item.note)}` : ''}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

function Compare({ block, t }: { block: DslBlock; t: Translate }): React.ReactElement {
  const body = JSONBody(block)
  const left = objectOf(body?.left)
  const right = objectOf(body?.right)
  if (left === undefined || right === undefined) {
    return <SimpleBlock block={block} title={block.attrs.title ?? t('block.compare')} />
  }
  return (
    <div className="tc-directive tc-directiveCmp">
      <p className="tc-directiveTitle">{str(body?.title) || block.attrs.title || t('block.compare')}</p>
      <div className="tc-cmp">
        <div>
          <b>{str(left.head)}</b>
          <ul>
            {arrayOf(left.items).map(str).map((point, index) => (
              <li key={index}>{point}</li>
            ))}
          </ul>
        </div>
        <div>
          <b>{str(right.head)}</b>
          <ul>
            {arrayOf(right.items).map(str).map((point, index) => (
              <li key={index}>{point}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

function Timeline({ block, t }: { block: DslBlock; t: Translate }): React.ReactElement {
  const events = arrayOf(JSONBody(block)?.events).map(objectOf).filter((event) => event !== undefined)
  if (events.length === 0) return <SimpleBlock block={block} title={block.attrs.title ?? t('block.timeline')} />
  return (
    <div className="tc-directive tc-directiveTimeline">
      {block.attrs.title ? <p className="tc-directiveTitle">{block.attrs.title}</p> : null}
      <ul className="tc-timeline">
        {events.map((event, index) => (
          <li key={index}>
            <span className="tc-timelineDate">{str(event?.date)}</span>
            <div>
              <b>{str(event?.title)}</b>
              {event?.desc ? <span>{str(event.desc)}</span> : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SimpleBlock({
  block,
  title,
  tone = '',
  activeSegmentId,
}: {
  block: DslBlock
  title: string
  tone?: string
  activeSegmentId?: string | undefined
}): React.ReactElement {
  return (
    <div className={`tc-directive${tone === '' ? '' : ` tc-directive${tone}`}`}>
      <p className="tc-directiveTitle">{title}</p>
      {block.body.trim() !== '' ? <Prose text={block.body} activeSegmentId={activeSegmentId} /> : null}
    </div>
  )
}

function directiveFallbackTitle(block: DslBlock, t: Translate): string {
  switch (block.directive) {
    case 'think':
      return block.attrs.title ?? t('block.thinking')
    case 'warn':
      return block.attrs.title ?? t('block.warning')
    case 'sidenote':
      return block.attrs.title ?? t('block.note')
    case 'board':
      return block.attrs.title ?? t('block.board')
    case 'annotation':
      return block.attrs.title ?? t('block.annotation')
    case 'replay':
      return block.attrs.title ?? t('block.replay')
    case 'lab':
      return block.attrs.caption ?? t('block.lab')
    default:
      return block.attrs.title ?? block.directive
  }
}

function BlockView({
  block,
  version,
  figures,
  figuresById,
  replayByCode,
  labByKey,
  clips,
  onPlayClip,
  activeSegmentId,
  t,
}: {
  block: DslBlock
  version: number
  figures: readonly StudentFigure[]
  figuresById: ReadonlyMap<string, WidgetFigure>
  replayByCode: ReadonlyMap<string, WidgetView>
  labByKey: ReadonlyMap<string, WidgetView>
  clips: readonly StudentClip[]
  onPlayClip: ((clip: StudentClip) => void) | undefined
  activeSegmentId?: string | undefined
  t: Translate
}): React.ReactElement {
  switch (block.directive) {
    case 'cards':
      return <Cards block={block} t={t} />
    case 'bignum':
      return <BigNumbers block={block} t={t} />
    case 'cmp':
      return <Compare block={block} t={t} />
    case 'timeline':
      return <Timeline block={block} t={t} />
    case 'think':
      return <SimpleBlock block={block} title={directiveFallbackTitle(block, t)} tone="Think" activeSegmentId={activeSegmentId} />
    case 'warn':
      return <SimpleBlock block={block} title={directiveFallbackTitle(block, t)} tone="Warn" activeSegmentId={activeSegmentId} />
    case 'sidenote':
      return <SimpleBlock block={block} title={directiveFallbackTitle(block, t)} tone="Note" activeSegmentId={activeSegmentId} />
    case 'board':
      return <SimpleBlock block={block} title={directiveFallbackTitle(block, t)} tone="Board" activeSegmentId={activeSegmentId} />
    case 'annotation':
      return <SimpleBlock block={block} title={directiveFallbackTitle(block, t)} tone="Annotation" activeSegmentId={activeSegmentId} />
    case 'replay': {
      const widget = block.attrs.code === undefined ? undefined : replayByCode.get(block.attrs.code)
      if (widget !== undefined) {
        return <WidgetHost widget={widget} figures={figuresById} />
      }
      return <SimpleBlock block={block} title={directiveFallbackTitle(block, t)} />
    }
    case 'lab': {
      if (version < 3) {
        return <SimpleBlock block={{ ...block, body: '' }} title={directiveFallbackTitle(block, t)} />
      }
      const parsed = dslLabAttrs.safeParse({
        key: block.attrs.key,
        ...(block.attrs.caption !== undefined ? { caption: block.attrs.caption } : {}),
      })
      const widget = parsed.success ? labByKey.get(normalizeArtifactKey(parsed.data.key)) : undefined
      if (!parsed.success || widget === undefined) {
        return (
          <SimpleBlock
            block={{ ...block, body: '' }}
            title={block.attrs.caption ?? t('block.labMissing')}
          />
        )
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
    case 'figure': {
      const figure = figures.find((candidate) => candidate.id === block.attrs.figureId)
      if (figure === undefined || (figure.svg === null && figure.url === null)) {
        return <SimpleBlock block={{ ...block, body: '' }} title={block.attrs.caption ?? t('block.figureMissing')} />
      }
      return (
        <figure className="tc-figure">
          {figure.svg !== null ? (
            <div className="tc-figureSvg" dangerouslySetInnerHTML={{ __html: figure.svg }} />
          ) : (
            <img src={figure.url!} alt={figure.alt} loading="lazy" referrerPolicy="no-referrer" />
          )}
          {figure.caption ? <figcaption>{figure.caption}</figcaption> : null}
        </figure>
      )
    }
    case 'clip': {
      const clip = clips.find(
        (candidate) =>
          candidate.segmentId === block.attrs.unitId || candidate.segmentId === block.attrs.segmentId,
      )
      const label = block.attrs.caption ?? clip?.label ?? t('section.clips')
      const active = clip !== undefined && clip.segmentId === activeSegmentId
      return (
        <div
          className={`tc-directive${active ? ' tc-directiveOn' : ''}`}
          {...(active ? { 'data-clip-active': 'true' } : {})}
        >
          <p className="tc-directiveTitle">{label}</p>
          {clip !== undefined && clip.playable && onPlayClip !== undefined ? (
            <button type="button" className="tc-btn tc-btnSmall" onClick={() => onPlayClip(clip)}>
              {t('section.play')}
            </button>
          ) : null}
        </div>
      )
    }
    default:
      return <SimpleBlock block={block} title={directiveFallbackTitle(block, t)} />
  }
}

export function DslBody({
  body,
  version,
  figures,
  widgets,
  clips,
  onPlayClip,
  activeSegmentId,
  t,
}: {
  body: string
  version: number | null
  figures: readonly StudentFigure[]
  widgets: readonly WidgetView[]
  clips: readonly StudentClip[]
  onPlayClip?: (clip: StudentClip) => void
  /** 当前播放的片段；命中的 `[[unit:…]]` 锚与 `:::clip` 块高亮。 */
  activeSegmentId?: string | undefined
  t: Translate
}): React.ReactElement {
  const figuresById = widgetFiguresOf(figures)
  let ast: DslAst | null = null
  try {
    ast = parseDsl(body, version ?? undefined)
  } catch {
    ast = null
  }
  if (ast === null) {
    return (
      <div className="tc-prose">
        <Prose text={body} activeSegmentId={activeSegmentId} />
      </div>
    )
  }
  const replayByCode = replayWidgetsByCode(ast, widgets)
  const labByKey = labWidgetsByKey(ast, widgets)
  const bodyVersion = version ?? ast.version
  let headingStart = 0
  return (
    <div className="tc-prose">
      {ast.segments.map((segment, index) => {
        if (segment.type === 'prose') {
          const start = headingStart
          headingStart += countHeadings(segment.text)
          return (
            <Prose
              key={`s-${index}`}
              text={segment.text}
              headingStart={start}
              activeSegmentId={activeSegmentId}
            />
          )
        }
        return (
          <BlockView
            key={`b-${index}-${segment.block.line}`}
            block={segment.block}
            version={bodyVersion}
            figures={figures}
            figuresById={figuresById}
            replayByCode={replayByCode}
            labByKey={labByKey}
            clips={clips}
            onPlayClip={onPlayClip}
            activeSegmentId={activeSegmentId}
            t={t}
          />
        )
      })}
    </div>
  )
}
