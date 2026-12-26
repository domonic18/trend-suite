/**
 * 课件渲染用到的最小图示视图：云端 FigureView 与学员端 StudentFigure 都结构兼容。
 * svg 为云端 diagram / svg 图示的内联矢量原文；学员端图示走签名 url、无 svg。
 */
export type WidgetFigure = {
  id: string
  caption: string | null
  url: string | null
  svg?: string | null
}
