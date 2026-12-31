import React from 'react'
import type { DslAlign } from '@trend-suite/contracts'
import { parseInline, parseProse, type InlineToken, type SpanAttrs } from '@trend-suite/dsl'
import { headingId } from './headings.js'

/**
 * 散文段（Markdown 子集）的渲染：标题 / 段落 / 引用 / 列表 / 表格与行内锚。
 * 共享解析器是 @trend-suite/dsl；容器块在 blocks/ 里按指令渲染。
 */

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

