/**
 * 内联锚的纯文本工具（arch/06 §10）：教师/学员可见面不出现内部 id——
 * `[[unit:…|标签]]` / `[[stock:代码|名称]]` 一律以「标签/名称」示人。
 * 生产实案（2026-12）：容器块正文（sidenote / warn 等）裸渲染，
 * 教师在课件页签直接看到 [[unit:su_…|…]] 原文。
 */

/** 内联锚切分：kind / ref / label 三段（可交互渲染逐段分发用）。 */
export const ANCHOR_SPLIT = /\[\[(unit|stock):([^\|\]\s]+)\|([^\]]+)\]\]/g

/** 把锚折叠成标签文本（标题、数据字段等不便交互的位置用）。 */
export function stripAnchors(text: string): string {
  return text.replace(ANCHOR_SPLIT, (_match, _kind: string, _ref: string, label: string) => label.trim())
}
