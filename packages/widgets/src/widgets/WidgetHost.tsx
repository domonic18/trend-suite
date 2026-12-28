'use client'

import React from 'react'
import type { WidgetView } from '@trend-suite/contracts'
import { Calculator, Image, Layers, ListChecks, type LucideIcon } from 'lucide-react'
import { WidgetBadge } from '../plain'
import type { WidgetFigure } from '../types'
import { assertionSummary, QUIZ_TITLES, WIDGET_TITLES } from '../widgetView'
import { ArtifactWidget } from './ArtifactWidget'
import { BarReplayWidget } from './BarReplayWidget'
import { ImageJuxtaposition, KlineAnnotator, StepReveal } from './ChartWidgets'
import { BranchingScenario, Flashcards, TimelineExplorer } from './InfoWidgets'
import { CalcTrainer, Checklist, McqQuiz, PatternQuiz } from './QuizWidgets'

/** 练习题页签的题型图标（与 QUIZ_TITLES 同键）。 */
const QUIZ_ICONS: Partial<Record<WidgetView['type'], LucideIcon>> = {
  'mcq-quiz': ListChecks,
  'pattern-quiz': Image,
  'calc-trainer': Calculator,
  flashcards: Layers,
}

/**
 * 课件宿主（arch/06 §7/§9）：12 类白名单**全部有渲染**——不留「有 spec 无渲染」
 * 的洞（预览页与学员端同一份注册表）。
 * 头部徽章是断言证明的人话汇总（arch/06 §11：只记证明，不记学员作答）——
 * 断言名是内部码，不进可见面。
 * quizNo（练习题页签传入）：头部换成「题号 + 题型」形态——选择题 / 识图题 /
 * 计算题一眼可辨，版本号等工程味 meta 不再出现。
 */

export function WidgetHost({
  widget,
  figures,
  quizNo,
  frameless = false,
}: {
  widget: WidgetView
  figures?: ReadonlyMap<string, WidgetFigure>
  /** 练习题页签的题号（1 起）；传入即按题型形态渲染头部。 */
  quizNo?: number
  /** 正文内联位（:::lab / :::replay）自带标题栏与卡片壳，不再套 widget-box 与头部。 */
  frameless?: boolean
}) {
  const figureMap = figures ?? new Map<string, WidgetFigure>()
  if (frameless) return <WidgetBody widget={widget} figures={figureMap} />
  const summary = assertionSummary(widget.assertions)
  const QuizIcon = quizNo !== undefined ? QUIZ_ICONS[widget.type] : undefined
  const meta = widget.type === 'bar-replay-decision' && widget.code ? `案例股 ${widget.code}` : `v${widget.version}`
  return (
    <section className="widget-box">
      <header className="widget-head">
        {quizNo !== undefined ? <span className="widget-qno">{quizNo}</span> : null}
        {QuizIcon ? <QuizIcon className="widget-qicon" size={14} strokeWidth={2} aria-hidden="true" /> : null}
        <b>{quizNo !== undefined ? (QUIZ_TITLES[widget.type] ?? WIDGET_TITLES[widget.type]) : WIDGET_TITLES[widget.type]}</b>
        {quizNo === undefined ? <span className="meta">{meta}</span> : null}
        <span className="grow" />
        <span className="widget-assertions">
          {summary ? (
            <WidgetBadge
              tone={summary.allPass ? 'ready' : 'draft'}
              title={summary.detail || undefined}
            >
              {summary.text}
            </WidgetBadge>
          ) : null}
        </span>
      </header>
      <WidgetBody widget={widget} figures={figureMap} />
    </section>
  )
}

function WidgetBody({ widget, figures }: { widget: WidgetView; figures: ReadonlyMap<string, WidgetFigure> }) {
  switch (widget.type) {
    case 'mcq-quiz':
      return <McqQuiz widget={widget} />
    case 'pattern-quiz':
      return <PatternQuiz widget={widget} />
    case 'calc-trainer':
      return <CalcTrainer widget={widget} />
    case 'checklist':
      return <Checklist widget={widget} />
    case 'flashcards':
      return <Flashcards widget={widget} />
    case 'timeline-explorer':
      return <TimelineExplorer widget={widget} />
    case 'branching-scenario':
      return <BranchingScenario widget={widget} />
    case 'kline-annotator':
      return <KlineAnnotator widget={widget} />
    case 'step-reveal':
      return <StepReveal widget={widget} />
    case 'image-juxtaposition':
      return <ImageJuxtaposition widget={widget} figures={figures} />
    case 'bar-replay-decision':
      return <BarReplayWidget widget={widget} />
    case 'interactive-artifact':
      return <ArtifactWidget widget={widget} />
    default: {
      // 穷尽守卫：新增 widgetType 漏登记渲染器在这里编译期报错；
      // 运行时走到这只剩存量脏数据——兜底一句人话，不白屏。
      const _exhaustive: never = widget.type
      return <span className="widget-unsupported">暂不支持该互动类型</span>
    }
  }
}
