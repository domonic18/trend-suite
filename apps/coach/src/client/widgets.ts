import type { DslAst, StudentFigure, WidgetView } from '@trend-suite/contracts'
import type { WidgetFigure } from '@trend-suite/widgets'

/**
 * 学员端课件视图装配（纯函数）：把节视图里的图示/控件数据整理成共享渲染包
 * (`@trend-suite/widgets`) 需要的形状，并决定哪些课件内联进正文、哪些单独列出。
 */

/** 学员端图示（签名 url、无内联 svg）→ 共享渲染包的最小图示视图。 */
export function widgetFiguresOf(figures: readonly StudentFigure[]): Map<string, WidgetFigure> {
  return new Map(
    figures.map((figure) => [
      figure.id,
      { id: figure.id, caption: figure.caption, url: figure.url, svg: null },
    ]),
  )
}

/** 正文里 `:::replay` 内联引用的课件 code（清单不再重复列）。 */
export function inlineReplayCodes(ast: DslAst | null): Set<string> {
  const codes = new Set<string>()
  if (ast === null) return codes
  for (const segment of ast.segments) {
    if (segment.type !== 'block' || segment.block.directive !== 'replay') continue
    const code = segment.block.attrs.code
    if (code) codes.add(code)
  }
  return codes
}

/** 正文 `:::replay` 按 code 定位的内联课件（只有逐根回放带 code）。 */
export function replayWidgetsByCode(
  ast: DslAst | null,
  widgets: readonly WidgetView[],
): Map<string, WidgetView> {
  const codes = inlineReplayCodes(ast)
  const byCode = new Map<string, WidgetView>()
  for (const widget of widgets) {
    if (widget.type === 'bar-replay-decision' && widget.code !== null && codes.has(widget.code)) {
      byCode.set(widget.code, widget)
    }
  }
  return byCode
}

/** 正文之外单独列出的课件（已被 `:::replay` 内联的不重复列）。 */
export function listedWidgets(ast: DslAst | null, widgets: readonly WidgetView[]): WidgetView[] {
  const codes = inlineReplayCodes(ast)
  return widgets.filter((widget) => !(widget.code !== null && codes.has(widget.code)))
}
