/**
 * 右栏动作 → 对话消息（arch/08 §4.1 工作流唯一性）：生产动作只有一个入口，
 * 就是对话流。右栏的「重试该节」「同步行情」按钮不发 HTTP 请求，只把动作
 * 说给 Agent——消息里带节 id，Agent 据此调 retry_section / resync_quotes。
 */

type SectionRef = { title: string; sectionId: string }

export function retrySectionMessage(section: SectionRef): string {
  return `重试「${section.title}」这一节（sectionId：${section.sectionId}）。`
}

export function resyncQuotesMessage(section: SectionRef): string {
  return `重新同步「${section.title}」的案例股行情（sectionId：${section.sectionId}），行情到齐后告诉我。`
}
