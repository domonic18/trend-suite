'use client'

import type { ReactNode } from 'react'
import { DSL_VERSION, normalizeArtifactKey, type SectionContentView } from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { EmptyState } from '@/components/kit/feedback'
import { BlockView } from './DocBlocks'
import { ProseBlock } from './DocProse'
import { EditableSeg } from './EditableSeg'
import { DOC_BODY_CLASS } from './docClasses'

/**
 * 正文 DSL 渲染器（arch/06 §10：渲染在客户端现场完成，绝不存渲染后 HTML）。
 * 解析与云端复检同源（同一个 parseDsl）；散文段展开与行内锚在 DocProse，
 * 容器块白名单分发在 DocBlocks，版式类集中在 docClasses。
 * 版本门禁按正文的 dslVersion 走（v1 正文不渲染 v2 溯源块）。
 * 编辑模式（T17，可选 `edit`）：散文段可点选、选中段由外部替换渲染（原位源码编辑框）；
 * 图示 / 回放块带角标供检查器定位——只包一层壳（EditableSeg），不改任何只读渲染。
 */

/** 编辑器挂进渲染器的插口：选段 / 选中段替换渲染；类型留在 courseware，实现由 production 注入。 */
export type DslEditChrome = {
  selectedKey: string | null
  onSelect: (target: { kind: 'prose' | 'figure' | 'replay'; line: number }) => void
  renderSegment?: (segment: { line: number; text: string }) => ReactNode
}

export function DslRenderer({
  content,
  edit,
}: {
  content: SectionContentView
  edit?: DslEditChrome | undefined
}) {
  if (!content.body) {
    return <EmptyState title="本节还没有正文产出" description="正文步完成后可预览。" />
  }
  const version = content.dslVersion ?? DSL_VERSION
  let ast
  try {
    ast = parseDsl(content.body, version)
  } catch (err) {
    return (
      <Alert variant="destructive" className="mb-3.5">
        <AlertDescription>正文解析失败：{(err as Error).message}</AlertDescription>
      </Alert>
    )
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
    <article className={DOC_BODY_CLASS}>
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
