import React from 'react'
import { parseJsonLenient } from '@trend-suite/contracts'
import type { DslAst, DslBlock, StudentClip, StudentFigure, WidgetView } from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { WidgetHost, type WidgetFigure } from '@trend-suite/widgets'
import type { Translate } from './errors.js'
import { listedWidgets, replayWidgetsByCode, widgetFiguresOf } from './widgets.js'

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

/** `[[unit:...|标签]]` / `[[stock:...|名称]]` 只露可读标签，不露出内部 id。 */
export function inlineText(text: string, keyPrefix = 'i'): React.ReactNode[] {
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[\[(?:unit|stock):[^|\]]+\|[^\]]+\]\])/g
  const pieces = text.split(pattern)
  return pieces.map((piece, index) => {
    const key = `${keyPrefix}-${index}`
    if (piece.startsWith('**') && piece.endsWith('**') && piece.length > 4) {
      return <strong key={key}>{piece.slice(2, -2)}</strong>
    }
    if (piece.startsWith('`') && piece.endsWith('`') && piece.length > 2) {
      return <code key={key}>{piece.slice(1, -1)}</code>
    }
    const anchor = /^\[\[(unit|stock):[^|\]]+\|([^\]]+)\]\]$/.exec(piece)
    if (anchor !== null) {
      return (
        <span key={key} className="tc-anchor" data-anchor-kind={anchor[1]}>
          {anchor[2]}
        </span>
      )
    }
    return <React.Fragment key={key}>{piece}</React.Fragment>
  })
}

/** 渲染教材的 Markdown 子集；DSL 容器块单独由 DslBody 映射。 */
export function Prose({ text, prefix = 'p' }: { text: string; prefix?: string }): React.ReactElement {
  const lines = text.split('\n')
  const nodes: React.ReactNode[] = []
  let paragraph: string[] = []
  let item: { kind: 'ul' | 'ol'; lines: string[] } | undefined

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    nodes.push(<p key={`${prefix}-p-${nodes.length}`}>{inlineText(paragraph.join('\n'), `${prefix}-p-${nodes.length}`)}</p>)
    paragraph = []
  }
  const flushList = (): void => {
    if (item === undefined) return
    const items = item.lines.map((line, index) => (
      <li key={`${prefix}-li-${nodes.length}-${index}`}>{inlineText(line, `${prefix}-li-${nodes.length}-${index}`)}</li>
    ))
    nodes.push(
      item.kind === 'ul' ? (
        <ul key={`${prefix}-list-${nodes.length}`}>{items}</ul>
      ) : (
        <ol key={`${prefix}-list-${nodes.length}`}>{items}</ol>
      ),
    )
    item = undefined
  }

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '')
    const heading = /^(#{1,3})\s+(.+)$/.exec(line)
    if (heading !== null) {
      flushParagraph()
      flushList()
      const level = heading[1]!.length
      const content = inlineText(heading[2]!, `${prefix}-h-${nodes.length}`)
      nodes.push(
        level === 1 ? (
          <h2 key={`${prefix}-h-${nodes.length}`}>{content}</h2>
        ) : level === 2 ? (
          <h3 key={`${prefix}-h-${nodes.length}`}>{content}</h3>
        ) : (
          <h4 key={`${prefix}-h-${nodes.length}`}>{content}</h4>
        ),
      )
      continue
    }
    const bullet = /^\s*[-*]\s+(.+)$/.exec(line)
    const ordered = /^\s*\d+[.)]\s+(.+)$/.exec(line)
    if (bullet !== null || ordered !== null) {
      flushParagraph()
      const kind = bullet === null ? 'ol' : 'ul'
      if (item !== undefined && item.kind !== kind) flushList()
      if (item === undefined) item = { kind, lines: [] }
      item.lines.push((bullet?.[1] ?? ordered?.[1])!)
      continue
    }
    const quote = /^>\s?(.*)$/.exec(line)
    if (quote !== null) {
      flushParagraph()
      flushList()
      nodes.push(
        <blockquote key={`${prefix}-q-${nodes.length}`}>{inlineText(quote[1]!, `${prefix}-q-${nodes.length}`)}</blockquote>,
      )
      continue
    }
    if (/^---+\s*$/.test(line)) {
      flushParagraph()
      flushList()
      nodes.push(<hr key={`${prefix}-hr-${nodes.length}`} />)
      continue
    }
    if (line.trim() === '') {
      flushParagraph()
      flushList()
      continue
    }
    paragraph.push(line)
  }
  flushParagraph()
  flushList()
  return <>{nodes}</>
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
    <div className="tc-directive">
      <p className="tc-directiveTitle">{block.attrs.title ?? t('block.cards')}</p>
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
    <div className="tc-directive">
      <p className="tc-directiveTitle">{block.attrs.title ?? t('block.bignum')}</p>
      <div className="tc-cardsMini">
        {items.map((item, index) => (
          <div className="tc-miniCard" key={index}>
            <b>{str(item?.value)}</b>
            <span>{str(item?.label)}{item?.note ? ` · ${str(item.note)}` : ''}</span>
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
    <div className="tc-directive">
      <p className="tc-directiveTitle">{str(body?.title) || block.attrs.title || t('block.compare')}</p>
      <div className="tc-cardsMini">
        <div className="tc-miniCard">
          <b>{str(left.head)}</b>
          <span>{arrayOf(left.items).map(str).join(' · ')}</span>
        </div>
        <div className="tc-miniCard">
          <b>{str(right.head)}</b>
          <span>{arrayOf(right.items).map(str).join(' · ')}</span>
        </div>
      </div>
    </div>
  )
}

function Timeline({ block, t }: { block: DslBlock; t: Translate }): React.ReactElement {
  const events = arrayOf(JSONBody(block)?.events).map(objectOf).filter((event) => event !== undefined)
  if (events.length === 0) return <SimpleBlock block={block} title={block.attrs.title ?? t('block.timeline')} />
  return (
    <div className="tc-directive">
      <p className="tc-directiveTitle">{block.attrs.title ?? t('block.timeline')}</p>
      <ul className="tc-miniTimeline">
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
}: {
  block: DslBlock
  title: string
  tone?: string
}): React.ReactElement {
  return (
    <div className={`tc-directive${tone === '' ? '' : ` tc-directive${tone}`}`}>
      <p className="tc-directiveTitle">{title}</p>
      {block.body.trim() !== '' ? <Prose text={block.body} prefix={`d-${block.line}`} /> : null}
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
    default:
      return block.attrs.title ?? block.directive
  }
}

function BlockView({
  block,
  figures,
  figuresById,
  replayByCode,
  clips,
  onPlayClip,
  t,
}: {
  block: DslBlock
  figures: readonly StudentFigure[]
  figuresById: ReadonlyMap<string, WidgetFigure>
  replayByCode: ReadonlyMap<string, WidgetView>
  clips: readonly StudentClip[]
  onPlayClip: ((clip: StudentClip) => void) | undefined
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
      return <SimpleBlock block={block} title={directiveFallbackTitle(block, t)} tone="Think" />
    case 'warn':
      return <SimpleBlock block={block} title={directiveFallbackTitle(block, t)} tone="Warn" />
    case 'sidenote':
    case 'board':
    case 'annotation':
      return <SimpleBlock block={block} title={directiveFallbackTitle(block, t)} />
    case 'replay': {
      const widget = block.attrs.code === undefined ? undefined : replayByCode.get(block.attrs.code)
      if (widget !== undefined) {
        return <WidgetHost widget={widget} figures={figuresById} />
      }
      return <SimpleBlock block={block} title={directiveFallbackTitle(block, t)} />
    }
    case 'figure': {
      const figure = figures.find((candidate) => candidate.id === block.attrs.figureId)
      if (figure === undefined) {
        return <SimpleBlock block={{ ...block, body: '' }} title={block.attrs.caption ?? t('block.figureMissing')} />
      }
      return (
        <figure className="tc-figure">
          <img src={figure.url} alt={figure.alt} loading="lazy" referrerPolicy="no-referrer" />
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
      return (
        <div className="tc-directive">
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

function ListedWidgets({
  widgets,
  figuresById,
  t,
}: {
  widgets: readonly WidgetView[]
  figuresById: ReadonlyMap<string, WidgetFigure>
  t: Translate
}): React.ReactElement | null {
  if (widgets.length === 0) return null
  return (
    <section className="tc-widgets">
      <h3>{t('section.widgets', { count: widgets.length })}</h3>
      {widgets.map((widget) => (
        <WidgetHost key={widget.id} widget={widget} figures={figuresById} />
      ))}
    </section>
  )
}

export function DslBody({
  body,
  version,
  figures,
  widgets,
  clips,
  onPlayClip,
  t,
}: {
  body: string
  version: number | null
  figures: readonly StudentFigure[]
  widgets: readonly WidgetView[]
  clips: readonly StudentClip[]
  onPlayClip?: (clip: StudentClip) => void
  t: Translate
}): React.ReactElement {
  const figuresById = widgetFiguresOf(figures)
  let ast: DslAst | null = null
  try {
    ast = parseDsl(body, version ?? undefined)
  } catch {
    ast = null
  }
  const listed = listedWidgets(ast, widgets)
  if (ast === null) {
    return (
      <>
        <Prose text={body} prefix="raw" />
        <ListedWidgets widgets={listed} figuresById={figuresById} t={t} />
      </>
    )
  }
  const replayByCode = replayWidgetsByCode(ast, widgets)
  return (
    <>
      <div className="tc-prose">
        {ast.segments.map((segment, index) =>
          segment.type === 'prose' ? (
            <Prose key={`s-${index}`} text={segment.text} prefix={`s-${index}`} />
          ) : (
            <BlockView
              key={`b-${index}-${segment.block.line}`}
              block={segment.block}
              figures={figures}
              figuresById={figuresById}
              replayByCode={replayByCode}
              clips={clips}
              onPlayClip={onPlayClip}
              t={t}
            />
          ),
        )}
      </div>
      <ListedWidgets widgets={listed} figuresById={figuresById} t={t} />
    </>
  )
}
