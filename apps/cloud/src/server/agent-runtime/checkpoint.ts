import 'server-only'
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres'
import { getEnv } from '@/env'

/**
 * PG checkpointer（进程内单例）：对话轮次与节级生产共用——崩溃/中断后
 * 同一段模型对话可续跑（模型记得写过什么、被拒过什么）；权威状态仍在
 * agent_events / sections.run_*，checkpoint 只是模型上下文的恢复运输层。
 */
let saverPromise: Promise<PostgresSaver> | null = null

export function getCheckpointer(): Promise<PostgresSaver> {
  if (!saverPromise) {
    saverPromise = (async () => {
      const saver = PostgresSaver.fromConnString(getEnv().DATABASE_URL)
      await saver.setup()
      return saver
    })()
  }
  return saverPromise
}

/** 节级 Agent 的 checkpointer 对话键（agent 执行面与重做清理共用同一口径）。 */
export function sectionCheckpointerKey(courseId: string, sectionId: string): string {
  return `${courseId}/${sectionId}/section`
}

/**
 * 第 attempt 次尝试的新对话键（arch/05 §7 失败分级）：LLM 侧失败的重试不续旧对话
 * （旧对话往往正是超时的原因），按尝试序号另起一段；旧对话不删——同一次尝试崩溃
 * 续跑时还能接上，人工重试时一并清掉。
 */
export function sectionAttemptKey(courseId: string, sectionId: string, attempt: number): string {
  return `${sectionCheckpointerKey(courseId, sectionId)}:a${attempt}`
}

/**
 * 页版车道（arch/05 §6.2）的对话键：与文章版分键——同一节换格式重产时，
 * 模型不该接上另一条车道的旧对话（工具集与产物口径完全不同）。
 */
export function deckCheckpointerKey(courseId: string, sectionId: string): string {
  return `${courseId}/${sectionId}/deck`
}

export function deckAttemptKey(courseId: string, sectionId: string, attempt: number): string {
  return `${deckCheckpointerKey(courseId, sectionId)}:a${attempt}`
}

/**
 * 清掉一节的模型对话：人工重试 / 审阅重做 = 新对话——旧对话里「本节已完成」
 * 的记忆会让模型直接收工不重做；FATAL 后的残留也会让它拒绝再动笔。自动重试
 * 与崩溃续跑不清（那两条路要的正是对话连续性）。按尝试分出的新对话一并清
 * （attempts 已清零，下轮又从第 1 次尝试的键起——残留的旧尝试对话不能被接上）。
 */
export async function clearSectionConversation(
  courseId: string,
  sectionId: string,
  attempts = 0,
): Promise<void> {
  const saver = await getCheckpointer()
  await saver.deleteThread(sectionCheckpointerKey(courseId, sectionId))
  await saver.deleteThread(deckCheckpointerKey(courseId, sectionId))
  for (let attempt = 1; attempt <= attempts; attempt++) {
    await saver.deleteThread(sectionAttemptKey(courseId, sectionId, attempt))
    await saver.deleteThread(deckAttemptKey(courseId, sectionId, attempt))
  }
}
