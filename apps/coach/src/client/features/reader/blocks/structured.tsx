import React from 'react'
import type { DslBlock } from '@trend-suite/contracts'
import { parseJsonLenient } from '@trend-suite/contracts'
import type { BlockProps } from './types.js'
import { arrayOf, objectOf, str } from './util.js'
import { SimpleBlock } from './SimpleBlock.js'

/**
 * JSON 结构块：cards / bignum / cmp / timeline。正文是宽松 JSON，
 * 解析不出预期结构时退回 SimpleBlock（保留原文，不让课件开天窗）。
 */

function JSONBody(block: DslBlock): Record<string, unknown> | undefined {
  try {
    return objectOf(parseJsonLenient(block.body))
  } catch {
    return undefined
  }
}

export function Cards({ block, context: { t } }: BlockProps): React.ReactElement {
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

export function BigNumbers({ block, context: { t } }: BlockProps): React.ReactElement {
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

export function Compare({ block, context: { t } }: BlockProps): React.ReactElement {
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

export function Timeline({ block, context: { t } }: BlockProps): React.ReactElement {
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

