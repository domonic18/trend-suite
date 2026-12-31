'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { DSL_VERSION, type CourseThemeId, type SectionContentView } from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { DeckFrame, WidgetHost } from '@trend-suite/widgets'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { StatusBadge } from '@/components/kit/status-badge'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { getSectionContent } from '../api'
import { DslRenderer, type DslEditChrome } from './DslRenderer'
import { ThemePicker } from './ThemePicker'
import { ThemeScope } from './ThemeScope'
import { DOC_ASIDE_CLASS, DOC_ASIDE_LAYOUT_CLASS, DOC_TOP_CLASS, DOC_WRAP_CLASS } from './docClasses'

/**
 * 节教材预览（迭代 6）：取 SectionContentView 单次全量（正文 + 四路图示 +
 * 内联证据单元 + 课件），渲染全部在客户端完成；正文未产出/被拒给明确占位。
 * 迭代 7 追加：课件清单（11 类全部渲染，含断言证明徽章）。
 * 迭代 12 追加（T17）：可选编辑插口——顶栏工具 / 右栏检查器 / 草稿正文（编辑中
 * 用草稿渲染，保存后以服务端正文为新基线）全部由 production 的 SectionEditor 注入，
 * courseware 只认「壳 + 插槽」，不引入编辑逻辑。
 */

/** 编辑器插口：类型留在 courseware（单向依赖），实现由 production 提供。 */
export type SectionEditChrome = {
  /** 顶栏工具（编辑/完成、撤销重做、保存、历史）。 */
  toggle?: ReactNode | undefined
  /** 右栏检查器；给了就两栏布局。 */
  aside?: ReactNode | undefined
  /** 编辑中的草稿正文（含正文外的全部产物视图）。 */
  draftContent?: SectionContentView | undefined
  /** 渲染器的编辑插口。 */
  dslEdit?: DslEditChrome | undefined
}

export function SectionPreview({
  courseId,
  sectionId,
  top,
  edit,
  onContent,
  reloadKey = 0,
  notice,
}: {
  courseId: string
  sectionId: string
  /** 顶栏右侧插槽（就绪度芯片 / 编辑工具）：拿到正文哈希做刷新键，正文一变就重取。 */
  top?: (state: { bodyHash: string | null }) => ReactNode
  edit?: SectionEditChrome | undefined
  /** 每次取到正文回调一次（编辑器据此拿到 bodyHash / 产物视图做基线）。 */
  onContent?: (content: SectionContentView) => void
  /** 变化即重取（保存 / 回退 / 换图 / K 线编辑后由编辑器 bump）。 */
  reloadKey?: number
  /** 顶栏下方的内联提示（保存失败 / 已回退）。 */
  notice?: ReactNode
}) {
  // 重取时保留旧正文（只进入刷新态）：保存 / 回退后不闪骨架。
  const { data: content, error, reload } = useAsyncResource(
    () => getSectionContent(courseId, sectionId),
    [courseId, sectionId, reloadKey],
    { errorMessage: '正文加载失败', keepPreviousData: true },
  )
  /** 主题色的本地即时值：选色乐观更新，正文重取后与服务端对齐。 */
  const [picked, setPicked] = useState<CourseThemeId | null>(null)
  useEffect(() => setPicked(null), [content])
  const theme = picked ?? content?.theme ?? 'classic'

  useEffect(() => {
    if (content) onContent?.(content)
  }, [content, onContent])

  const figuresById = useMemo(
    () => new Map((content?.figures ?? []).map((figure) => [figure.id, figure])),
    [content],
  )

  /** 正文里已内联渲染的 :::replay code（清单里不重复列）。 */
  const inlineReplayCodes = useMemo(() => {
    if (!content?.body) return new Set<string>()
    try {
      const ast = parseDsl(content.body, content.dslVersion ?? DSL_VERSION)
      const codes = new Set<string>()
      for (const segment of ast.segments) {
        if (segment.type !== 'block') continue
        if (segment.block.directive !== 'replay') continue
        const code = segment.block.attrs.code
        if (code) codes.add(code)
      }
      return codes
    } catch {
      return new Set<string>()
    }
  }, [content])

  if (error && !content) {
    return (
      <Alert variant="destructive" className="mb-3.5">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    )
  }
  if (!content) return <Skeleton className="h-[360px] w-full rounded-xl" />

  const listedWidgets = content.widgets.filter(
    (widget) => !(widget.code && inlineReplayCodes.has(widget.code)),
  )

  const shown = edit?.draftContent ?? content
  const deck = content.format === 'deck' ? content.deck : null

  return (
    <ThemeScope theme={theme} className={cn(DOC_WRAP_CLASS, edit?.aside && DOC_ASIDE_LAYOUT_CLASS)}>
      <div className="min-w-0">
        {error ? (
          <Alert variant="destructive" className="mb-3.5">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {notice}
        <div className={DOC_TOP_CLASS}>
          <b className="text-[13px] text-ink">{content.title}</b>
          <span>
            {deck
              ? `节 ${content.sectionId} · 页版课件 · ${deck.pages} 页 · ${content.caseStocks.length} 案例股`
              : `节 ${content.sectionId} · DSL v${content.dslVersion ?? '-'} · ${content.figures.length} 图示 · ${content.caseStocks.length} 案例股 · ${content.widgets.length} 课件`}
          </span>
          <span className="flex-1" />
          {edit?.toggle}
          {top ? top({ bodyHash: content.bodyHash }) : null}
          <ThemePicker courseId={courseId} theme={theme} onChange={setPicked} />
          {content.bodyStatus === 'draft' ? (
            <StatusBadge tone="success" dot={false} className="ml-auto">
              正文已产出
            </StatusBadge>
          ) : null}
          {content.bodyStatus === 'rejected' ? (
            <StatusBadge tone="warn" dot={false} className="ml-auto">
              正文曾被复检拒绝
            </StatusBadge>
          ) : null}
          <Button variant="outline" size="sm" onClick={reload}>
            刷新
          </Button>
        </div>
        {deck ? (
          <DeckFrame doc={deck.doc} title={content.title} />
        ) : (
          <>
            <DslRenderer content={shown} edit={edit?.dslEdit} />
            {listedWidgets.length > 0 ? (
              <section className="widget-list">
                <b className="widget-list-title">本节课件（{listedWidgets.length}）</b>
                {listedWidgets.map((widget) => (
                  <WidgetHost key={widget.id} widget={widget} figures={figuresById} />
                ))}
              </section>
            ) : null}
          </>
        )}
      </div>
      {edit?.aside ? <aside className={DOC_ASIDE_CLASS}>{edit.aside}</aside> : null}
    </ThemeScope>
  )
}
