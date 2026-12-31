import React from 'react'
import type { DslAst, StudentClip, StudentFigure, WidgetView } from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { BlockView } from './blocks/registry.js'
import { countHeadings } from './headings.js'
import { Prose } from './prose.js'
import type { Translate } from '../../lib/errors.js'
import { labWidgetsByKey, replayWidgetsByCode, widgetFiguresOf } from '../../lib/widgets.js'

/**
 * 一节正文的渲染：散文段交给 Prose，容器块按指令交给 blocks/registry。
 * 解析失败按整段原文渲染（与大纲的标题提取同口径）。
 */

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
            context={{
              t,
              version: bodyVersion,
              figures,
              figuresById,
              replayByCode,
              labByKey,
              clips,
              onPlayClip,
              activeSegmentId,
            }}
          />
        )
      })}
    </div>
  )
}
