import { humanizeSectionFailure } from '@trend-suite/contracts'

/**
 * 右栏动作 → 对话消息（arch/08 §4.1 工作流唯一性）：生产动作的入口是对话流。
 * 右栏的「重试该节」按钮不发 HTTP 请求，只把动作说给 Agent——消息里带节 id，
 * Agent 据此调 retry_section。
 *
 * 「同步行情」不在此列：K 线页签的取数是读侧补数，直连拉行情源（不经 Agent），
 * 但服务端仍把动作留痕进对话流。
 */

type SectionRef = { title: string; sectionId: string; runLastError?: string | null }

export function retrySectionMessage(section: SectionRef): string {
  const why = section.runLastError ? `（挂起原因：${humanizeSectionFailure(section.runLastError)}）` : ''
  return `重试「${section.title}」这一节${why}（sectionId：${section.sectionId}）。`
}
