'use client'

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { agentLimits, type AgentQuestionOption } from '@trend-suite/contracts'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

import dynamic from 'next/dynamic'

/** 对话 markdown 懒加载：streamdown + shiki 语法高亮是 bundle 大头，首屏不打包。 */
const ChatMarkdown = dynamic(() => import('./ChatMarkdown').then((m) => m.ChatMarkdown), { ssr: false })

/**
 * AskQuestion 确认卡（arch/08 §6，对齐 SasanImmersive ApprovalCard 的内嵌形态）：
 * radio 选项卡（label + 说明 + 推荐徽章）+「填写其他想法」自由文本 + 提交；
 * 已答后折叠为「问 + 答」回执（问题降灰一行、所选答案主色胶囊）可展开回看；
 * 被后续提问取代的未答卡显示取代说明。
 */

/** 卡体：主色描边（待答）→ 中性描边（已答 / 已取代）。 */
const ASK_CLASS = 'my-0.5 rounded-xl border border-[color-mix(in_srgb,var(--p-pri)_35%,var(--p-line))] bg-bg shadow-sm'
const ASK_BODY_CLASS = 'flex flex-col gap-2.5 px-3.5 pt-2.5 pb-3'
const ASK_Q_CLASS = 'min-w-0 flex-1 truncate text-[13px] text-ink'
const BADGE_CLASS = 'rounded-full px-2.5 py-0.5 text-xs whitespace-nowrap'
const SUMMARY_CLASS =
  'flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 select-none [&::-webkit-details-marker]:hidden'
/** 选项卡：label + 说明 + 右侧对勾圈。 */
const OPT_CLASS = 'flex items-center gap-2.5 rounded-[var(--r-ctrl)] border border-line bg-bg px-3 py-[9px] text-left'
const OPT_TEXT_CLASS = 'flex min-w-0 flex-1 flex-col gap-0.5 [&_b]:text-[13px] [&_b]:text-ink [&_small]:text-xs [&_small]:leading-[1.5] [&_small]:text-mut'
const OPT_CHECK_CLASS =
  'inline-flex size-5 flex-none items-center justify-center rounded-full border-[1.5px] border-line text-xs text-transparent'
/** 已选：主色描边 + 对勾圈实底。 */
const OPT_ON_CLASS = 'border-pri bg-pri-soft [&_.opt-check]:border-pri [&_.opt-check]:bg-pri [&_.opt-check]:text-white'

/** 选项内容（label + 推荐徽章 + 说明）：三种形态共用。 */
function OptionText({ option }: { option: AgentQuestionOption }) {
  return (
    <span className={OPT_TEXT_CLASS}>
      <span className="flex min-w-0 items-center gap-[7px] [&_b]:wrap-anywhere">
        <b>{option.label}</b>
        {option.recommended ? (
          <span className="flex-none rounded-full bg-pri-soft px-2 py-px text-[11px] font-semibold text-pri">推荐</span>
        ) : null}
      </span>
      {option.description ? <small>{option.description}</small> : null}
    </span>
  )
}

export function QuestionCard({
  question,
  options,
  locked,
  selectedIndex,
  selectedNote,
  answering,
  superseded,
  pending,
  onAnswer,
}: {
  question: string
  options: AgentQuestionOption[]
  locked: boolean
  selectedIndex: number | null
  /** 已答卡展示的教师附言。 */
  selectedNote?: string | null
  answering: boolean
  /** 未答但已被后续提问/对话取代（409 不可补答）。 */
  superseded: boolean
  /** 当前待答的那张卡：新卡出现时把焦点交给它（arch/08 §6 a11y）。 */
  pending: boolean
  onAnswer: (optionIndex: number, note: string) => void
}) {
  const [picked, setPicked] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([])

  // 卡片重新激活（如新一轮提问）时重置本地草稿
  useEffect(() => {
    if (!locked) {
      setPicked(null)
      setNote('')
    }
  }, [locked])

  // 新待答卡出现时把焦点交给第一项：教师不必先 Tab 一路找过来。
  useEffect(() => {
    if (pending && !locked && !superseded) optionRefs.current[0]?.focus()
  }, [pending, locked, superseded])

  // 已答：折叠成「问 + 答」两行回执（主流 Q/A 形态：问题降灰一行，所选答案
  // 用主色胶囊醒目呈现——确认过的事一眼可辨），可展开回看全部选项
  if (locked) {
    const chosen = selectedIndex !== null ? options[selectedIndex] : undefined
    return (
      <details className={cn(ASK_CLASS, 'border-line')}>
        <summary className={cn(SUMMARY_CLASS, 'min-w-0 flex-col items-start gap-[7px]')}>
          <span className="flex min-w-0 max-w-full items-center gap-2">
            <span className={cn(BADGE_CLASS, 'bg-success-soft text-success')}>已回答</span>
            <span className={cn(ASK_Q_CLASS, 'text-[12.5px] text-mut')}>{question}</span>
          </span>
          {chosen ? (
            <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 wrap-anywhere rounded-full bg-pri-soft px-3 py-1 text-[13px] font-semibold text-pri-deep">
              ✓ {chosen.label}
            </span>
          ) : null}
        </summary>
        <div className={ASK_BODY_CLASS}>
          <div className="flex flex-col gap-2">
            {options.map((option, index) => (
              <div key={index} className={cn(OPT_CLASS, selectedIndex === index && OPT_ON_CLASS)}>
                <OptionText option={option} />
                <span className={cn(OPT_CHECK_CLASS, 'opt-check')} aria-hidden="true">
                  ✓
                </span>
              </div>
            ))}
          </div>
          {selectedNote ? <p className="m-0 text-xs text-mut">附言：{selectedNote}</p> : null}
        </div>
      </details>
    )
  }

  // 被后续提问取代：不可作答，仅可展开查看
  if (superseded) {
    return (
      <details className={cn(ASK_CLASS, 'border-line opacity-75')}>
        <summary className={SUMMARY_CLASS}>
          <span className={cn(BADGE_CLASS, 'bg-soft text-faint')}>已被后续对话取代</span>
          <span className={ASK_Q_CLASS}>{question}</span>
        </summary>
        <div className={ASK_BODY_CLASS}>
          <ChatMarkdown text={question} />
          <div className="flex flex-col gap-2">
            {options.map((option, index) => (
              <div key={index} className={OPT_CLASS}>
                <OptionText option={option} />
              </div>
            ))}
          </div>
        </div>
      </details>
    )
  }

  // 待答：radio 选项 + 附言 + 提交
  // 键盘语义按 ARIA radiogroup 约定：漫游 tabindex（选中项可 Tab 进入）+
  // 方向键在选项间移动并选中（Home/End 到首尾，空格/回车选中当前项）。
  const activeIndex = picked ?? 0
  function onGroupKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const count = options.length
    if (count === 0) return
    const current = picked ?? 0
    let next: number | null = null
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (current + 1) % count
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (current - 1 + count) % count
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = count - 1
    else if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      setPicked(current)
      return
    }
    if (next === null) return
    event.preventDefault()
    setPicked(next)
    optionRefs.current[next]?.focus()
  }

  return (
    <fieldset
      className={cn(ASK_CLASS, 'min-w-0 disabled:opacity-70')}
      data-pending-question
      disabled={answering}
    >
      <legend className="ml-2.5 rounded-full bg-pri-soft px-2.5 py-0.5 text-xs font-semibold text-pri">
        制作 Agent 提问
      </legend>
      <div className={ASK_BODY_CLASS}>
        <div className="text-[15px] font-medium text-ink [&_.markdown]:text-[15px] [&_.markdown]:font-medium [&_.markdown]:text-ink">
          <ChatMarkdown text={question} />
        </div>
        <div className="flex flex-col gap-2" role="radiogroup" aria-label="选项" onKeyDown={onGroupKeyDown}>
          {options.map((option, index) => (
            <button
              key={index}
              ref={(element) => {
                optionRefs.current[index] = element
              }}
              type="button"
              role="radio"
              aria-checked={picked === index}
              tabIndex={index === activeIndex ? 0 : -1}
              className={cn(
                OPT_CLASS,
                'cursor-pointer transition-[border-color,background] duration-100 hover:not-disabled:border-[color-mix(in_srgb,var(--p-pri)_45%,var(--p-line))] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-pri',
                picked === index && OPT_ON_CLASS,
              )}
              onClick={() => setPicked(index)}
            >
              <OptionText option={option} />
              <span className={cn(OPT_CHECK_CLASS, 'opt-check')} aria-hidden="true">
                ✓
              </span>
            </button>
          ))}
        </div>
        <Textarea
          ref={noteRef}
          className="min-h-[44px] resize-y rounded-[var(--r-ctrl)] text-[13px]"
          value={note}
          maxLength={agentLimits.answerNote}
          rows={2}
          placeholder="填写其他想法（可选，随所选选项一起交给 Agent）"
          onChange={(event) => setNote(event.target.value)}
        />
        <div className="flex items-center gap-2.5">
          <Button
            type="button"
            className="rounded-[var(--r-ctrl)]"
            disabled={picked === null || answering}
            onClick={() => picked !== null && onAnswer(picked, note.trim())}
          >
            {answering ? '提交中…' : '提交回答'}
          </Button>
          <span className="text-xs text-faint">或跳过这张卡，直接在下方输入框回复</span>
        </div>
      </div>
    </fieldset>
  )
}
