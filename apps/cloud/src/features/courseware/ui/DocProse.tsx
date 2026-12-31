'use client'

import { Fragment, useState, type CSSProperties, type ReactNode } from 'react'
import type { CaseStockView, DslAlign, SectionContentView, SourceUnitView } from '@trend-suite/contracts'
import { parseInline, parseProse, stripAnchors, type InlineToken, type SpanAttrs } from '@trend-suite/dsl'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { StockAnchor } from './StockAnchor'
import { UnitAnchorCard } from './UnitAnchorCard'
import {
  DOC_BODY_CLASS,
  DOC_CODE_CLASS,
  DOC_HEADING_CLASS,
  DOC_HEADING_SIZE_CLASS,
  DOC_LIST_CLASS,
  DOC_LIST_ITEM_CLASS,
  DOC_LIST_ORDERED_CLASS,
  DOC_PARA_CLASS,
  DOC_QUOTE_CLASS,
  DOC_SPAN_COLOR_CLASS,
  DOC_SPAN_SIZE_CLASS,
  DOC_SPAN_UNDERLINE_CLASS,
  DOC_TABLE_CELL_CLASS,
  DOC_TABLE_CLASS,
  DOC_TABLE_HEAD_CLASS,
  DOC_TABLE_ROW_CLASS,
  DOC_TABLE_WRAP_CLASS,
  DOC_TASK_CLASS,
  UNIT_ANCHOR_CLASS,
  UNIT_ANCHOR_ON_CLASS,
} from './docClasses'

/**
 * 散文段展开（arch/06 §10）：Markdown 子集（标题 / 段落 / 列表 / 任务列表 / 引用 /
 * 表格 / 粗斜体与行内代码）加 [[unit:]] / [[stock:]] 内联锚。节点解析在 packages/dsl
 * 的纯函数里，这里只负责把节点摆成组件。
 */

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
              <Tag
                key={index}
                className={cn(DOC_HEADING_CLASS, DOC_HEADING_SIZE_CLASS[node.level])}
                style={alignStyle(node.align)}
              >
                <PlainInline text={node.text} />
              </Tag>
            )
          }
          case 'paragraph':
            return (
              <p className={DOC_PARA_CLASS} key={index} style={alignStyle(node.align)}>
                <AnchorText text={node.text} {...anchors} />
              </p>
            )
          case 'quote':
            return (
              <blockquote className={DOC_QUOTE_CLASS} key={index}>
                <AnchorText text={node.text} {...anchors} />
              </blockquote>
            )
          case 'list': {
            const Tag = node.ordered ? 'ol' : 'ul'
            return (
              <Tag key={index} className={cn(DOC_LIST_CLASS, node.ordered && DOC_LIST_ORDERED_CLASS)}>
                {node.items.map((item, i) => (
                  <li key={i} className={cn(DOC_LIST_ITEM_CLASS, item.checked !== null && DOC_TASK_CLASS)}>
                    {item.checked === null ? null : (
                      <Checkbox
                        checked={item.checked}
                        disabled
                        tabIndex={-1}
                        aria-label={item.checked ? '已完成' : '未完成'}
                        className="translate-y-px disabled:opacity-100"
                      />
                    )}
                    <AnchorText text={item.text} {...anchors} />
                  </li>
                ))}
              </Tag>
            )
          }
          case 'table':
            return (
              <div className={DOC_TABLE_WRAP_CLASS} key={index}>
                <Table className={DOC_TABLE_CLASS}>
                  <TableHeader>
                    <TableRow className={DOC_TABLE_ROW_CLASS}>
                      {node.header.map((cell, i) => (
                        <TableHead
                          key={i}
                          className={DOC_TABLE_HEAD_CLASS}
                          style={node.align[i] ? { textAlign: node.align[i]! } : undefined}
                        >
                          <PlainInline text={cell} />
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {node.rows.map((row, r) => (
                      <TableRow key={r} className={DOC_TABLE_ROW_CLASS}>
                        {row.map((cell, c) => (
                          <TableCell
                            key={c}
                            className={DOC_TABLE_CELL_CLASS}
                            style={node.align[c] ? { textAlign: node.align[c]! } : undefined}
                          >
                            <AnchorText text={cell} {...anchors} />
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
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
    <div className={cn(DOC_BODY_CLASS, 'max-w-none rounded-[8px] px-0 pt-0 pb-1')}>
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

// ---------------------------------------------------------------- 行内

function emphasisNode(token: Extract<InlineToken, { type: 'text' | 'bold' | 'italic' | 'code' }>): ReactNode {
  switch (token.type) {
    case 'text':
      return token.text
    case 'bold':
      return <b>{token.text}</b>
    case 'italic':
      return <i>{token.text}</i>
    case 'code':
      return <code className={DOC_CODE_CLASS}>{token.text}</code>
  }
}

function spanClassName(attrs: SpanAttrs): string {
  return cn(
    attrs.c ? DOC_SPAN_COLOR_CLASS[attrs.c] : '',
    attrs.s ? DOC_SPAN_SIZE_CLASS[attrs.s] : '',
    attrs.u ? DOC_SPAN_UNDERLINE_CLASS : '',
  )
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
export function AnchorText({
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
            className={cn(UNIT_ANCHOR_CLASS, active && UNIT_ANCHOR_ON_CLASS)}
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
