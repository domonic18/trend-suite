'use client'

import type { AgentEventView } from '@trend-suite/contracts'
import styles from './agent-chat.module.css'

// ---------------------------------------------------------------- 散件

/**
 * 「已被后续提问取代」只适用于模型中断卡（对应服务端 409 防过期）：
 * 审阅卡等 server 卡绑定确定性动作，无论后面来了几张新卡都可补答——
 * 两节并行各自发卡时，先到的那张不能被取代说明杀掉唯一入口。
 */
export function isSuperseded(
  event: Extract<AgentEventView, { kind: 'ask' }>,
  answered: boolean,
  pendingAskId: string | null,
): boolean {
  return !answered && event.source === 'agent' && pendingAskId !== event.id
}

export function AnswerLine({ event }: { event: Extract<AgentEventView, { kind: 'answer' }> }) {
  return (
    <div className="ans">
      已选：<b>{event.label}</b>
      {event.note ? <span className={styles.ansNote}>（附言：{event.note}）</span> : null}
    </div>
  )
}

/** 本轮制作收尾（production_completed）：文案自带完成计数与挂起提示。 */
export function SummaryCard({ event }: { event: Extract<AgentEventView, { kind: 'note' }> }) {
  const ok = event.level === 'ok'
  return (
    <div className={`${styles.stepCard} ${ok ? styles.stepCardDone : styles.stepCardErr}`}>
      <div className={styles.stepCardHead}>
        <span className={`${styles.stepStateIcon} ${ok ? styles.stepStateOk : ''}`} aria-hidden="true">
          {ok ? '✓' : '⏸'}
        </span>
        <span>{event.text}</span>
      </div>
    </div>
  )
}

export function clockOf(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}
