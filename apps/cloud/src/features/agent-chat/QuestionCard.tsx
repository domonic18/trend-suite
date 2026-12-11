'use client'

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { agentLimits, type AgentQuestionOption } from '@trend-suite/contracts'
import styles from './agent-chat.module.css'

import dynamic from 'next/dynamic'

/** 对话 markdown 懒加载：streamdown + shiki 语法高亮是 bundle 大头，首屏不打包。 */
const ChatMarkdown = dynamic(() => import('./ChatMarkdown').then((m) => m.ChatMarkdown), { ssr: false })

/**
 * AskQuestion 确认卡（arch/08 §6，对齐 SasanImmersive ApprovalCard 的内嵌形态）：
 * radio 选项卡（label + 说明 + 推荐徽章）+「填写其他想法」自由文本 + 提交；
 * 已答后折叠为「问 + 答」回执（问题降灰一行、所选答案主色胶囊）可展开回看；
 * 被后续提问取代的未答卡显示取代说明。
 */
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
      <details className={`${styles.ask} ${styles.askDone}`}>
        <summary className={styles.askSummaryDone}>
          <span className={styles.askDoneQ}>
            <span className={styles.askBadge}>已回答</span>
            <span className={styles.askQ}>{question}</span>
          </span>
          {chosen ? <span className={styles.askAnswer}>✓ {chosen.label}</span> : null}
        </summary>
        <div className={styles.askBody}>
          <div className={styles.opts}>
            {options.map((option, index) => (
              <div
                key={index}
                className={`${styles.opt} ${selectedIndex === index ? styles.optOn : ''}`}
              >
                <span className={styles.optText}>
                  <span className={styles.optLabel}>
                    <b>{option.label}</b>
                    {option.recommended ? <span className={styles.optRec}>推荐</span> : null}
                  </span>
                  {option.description ? <small>{option.description}</small> : null}
                </span>
                <span className={styles.optCheck} aria-hidden="true">✓</span>
              </div>
            ))}
          </div>
          {selectedNote ? <p className={styles.askNote}>附言：{selectedNote}</p> : null}
        </div>
      </details>
    )
  }

  // 被后续提问取代：不可作答，仅可展开查看
  if (superseded) {
    return (
      <details className={`${styles.ask} ${styles.askStale}`}>
        <summary className={styles.askSummary}>
          <span className={styles.askBadgeStale}>已被后续对话取代</span>
          <span className={styles.askQ}>{question}</span>
        </summary>
        <div className={styles.askBody}>
          <ChatMarkdown text={question} />
          <div className={styles.opts}>
            {options.map((option, index) => (
              <div key={index} className={styles.opt}>
                <span className={styles.optText}>
                  <b>{option.label}</b>
                  {option.description ? <small>{option.description}</small> : null}
                </span>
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
      className={styles.ask}
      data-pending-question
      disabled={answering}
    >
      <legend className={styles.askBadgeLive}>制作 Agent 提问</legend>
      <div className={styles.askBody}>
        <div className={styles.askTitle}>
          <ChatMarkdown text={question} />
        </div>
        <div className={styles.opts} role="radiogroup" aria-label="选项" onKeyDown={onGroupKeyDown}>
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
              className={`${styles.opt} ${styles.optBtn} ${picked === index ? styles.optOn : ''}`}
              onClick={() => setPicked(index)}
            >
              <span className={styles.optText}>
                <span className={styles.optLabel}>
                  <b>{option.label}</b>
                  {option.recommended ? <span className={styles.optRec}>推荐</span> : null}
                </span>
                {option.description ? <small>{option.description}</small> : null}
              </span>
              <span className={styles.optCheck} aria-hidden="true">✓</span>
            </button>
          ))}
        </div>
        <textarea
          ref={noteRef}
          className={styles.noteInput}
          value={note}
          maxLength={agentLimits.answerNote}
          rows={2}
          placeholder="填写其他想法（可选，随所选选项一起交给 Agent）"
          onChange={(event) => setNote(event.target.value)}
        />
        <div className={styles.askActions}>
          <button
            type="button"
            className={styles.askSubmit}
            disabled={picked === null || answering}
            onClick={() => picked !== null && onAnswer(picked, note.trim())}
          >
            {answering ? '提交中…' : '提交回答'}
          </button>
          <span className={styles.askHint}>或跳过这张卡，直接在下方输入框回复</span>
        </div>
      </div>
    </fieldset>
  )
}
