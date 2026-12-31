import type { DslBlock, StudentClip, StudentFigure, WidgetView } from '@trend-suite/contracts'
import type { WidgetFigure } from '@trend-suite/widgets'
import type { Translate } from '../../../lib/errors.js'

/** 一个容器块渲染时要用的上下文：节内的图示、内联课件、片段与当前播放片段。 */
export interface BlockContext {
  t: Translate
  /** 正文 DSL 版本（版本门禁，如 :::lab 只在 v3 起可用）。 */
  version: number
  figures: readonly StudentFigure[]
  figuresById: ReadonlyMap<string, WidgetFigure>
  replayByCode: ReadonlyMap<string, WidgetView>
  labByKey: ReadonlyMap<string, WidgetView>
  clips: readonly StudentClip[]
  onPlayClip: ((clip: StudentClip) => void) | undefined
  activeSegmentId: string | undefined
}

export interface BlockProps {
  block: DslBlock
  context: BlockContext
}

/** 指令 → 渲染组件。新增一种容器块 = 在 registry.tsx 里注册一条。 */
export type BlockRenderer = (props: BlockProps) => React.ReactElement
