'use client'

import type {
  AgentPhase,
  AgentStreamResponse,
  AnswerQuestionResponse,
  SendMessageResponse,
  StopAgentRunResponse,
} from '@trend-suite/contracts'
import { apiRequest } from '@/features/lib/http'
import { getToken } from '@/features/accounts/session'

/**
 * 发送一条用户消息（落库回显；agent 回复经事件流增量到达）。
 * origin：页面动作（建课 / 选择素材 / 重新起草）合成消息的来源标签，
 * 对话流据此渲染成「页面操作 · {origin}」而不是教师键入的消息。
 * wake:false 只留痕不叫醒（缺省 true）——建课这类留痕等真正有活干再起跑。
 */
export function sendAgentMessage(
  courseId: string,
  phase: AgentPhase,
  text: string,
  origin?: string,
  wake?: boolean,
): Promise<SendMessageResponse> {
  return apiRequest<SendMessageResponse>(
    `/v1/admin/content/courses/${courseId}/agent/${phase}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({
        text,
        ...(origin ? { origin } : {}),
        ...(wake === false ? { wake: false } : {}),
      }),
    },
  )
}

/** 回答确认卡（选项下标 + 可选附言）；选项绑定的确定性动作由服务端执行，不经模型。 */
export function answerAgentQuestion(
  courseId: string,
  askId: string,
  optionIndex: number,
  note?: string,
): Promise<AnswerQuestionResponse> {
  return apiRequest<AnswerQuestionResponse>(
    `/v1/admin/content/courses/${courseId}/agent/messages/${askId}/answer`,
    { method: 'POST', body: JSON.stringify(note ? { optionIndex, note } : { optionIndex }) },
  )
}

/** 停止本阶段的在途对话回复（轮边界安全中止）。 */
export function stopAgentRun(
  courseId: string,
  phase: AgentPhase,
): Promise<StopAgentRunResponse> {
  return apiRequest<StopAgentRunResponse>(
    `/v1/admin/content/courses/${courseId}/agent/${phase}/stop`,
    { method: 'POST' },
  )
}

/** 增量拉取线程事件（cursor=0 首拉全量）——SSE 失联时的降级通道。 */
export function streamAgent(
  courseId: string,
  phase: AgentPhase,
  cursor: number,
): Promise<AgentStreamResponse> {
  return apiRequest<AgentStreamResponse>(
    `/v1/admin/content/courses/${courseId}/agent/${phase}/stream?cursor=${cursor}`,
  )
}

/**
 * 打开 SSE 事件流（arch/08 §3 主通道）：会话令牌只走 Authorization 头，
 * 原生 EventSource 带不了头——用 fetch 流式读取，返回供手写 SSE 解析的 body。
 *
 * 断线重连按 SSE 规范带 Last-Event-ID（游标口径：事件 seq）；服务端优先取
 * 查询串 cursor，缺省时取该头——两条路带的都是同一个 seq，不存在两套口径。
 */
export async function openAgentEvents(
  courseId: string,
  phase: AgentPhase,
  lastEventId: number | null,
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const token = getToken()
  const headers: Record<string, string> = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (lastEventId !== null) headers['last-event-id'] = String(lastEventId)
  const res = await fetch(`/v1/admin/content/courses/${courseId}/agent/${phase}/events`, {
    headers,
    signal,
    cache: 'no-store',
  })
  if (!res.ok || !res.body) {
    throw new Error(`事件流连接失败（${res.status}）`)
  }
  return res.body
}