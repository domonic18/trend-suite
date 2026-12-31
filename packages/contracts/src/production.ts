import { z } from 'zod'
import { idShape } from './ids'
import { productionSectionStatus } from './enums'
import { sectionContentBodyStatus } from './content'
import { coursewareFormat } from './deck'
import { outlineNodeView } from './plans'
import { SECTION_TOOL_LABELS } from './agent-tools'
import { sectionQuality } from './quality'

/**
 * 节级 Agent 生产——工作区视图（arch/05 §6 / arch/08 v9，教师端需求 T10/T11）：
 * 每节**一次 Agent 运行**自主完成全部产物，产物必过工具级校验（拒绝 ≤3 次
 * 同对话自纠，超限挂起）；运行状态在 sections.run_* 列，绝不部分落库
 * （对外只认 complete 节）。
 *
 * 过程呈现由消息流承载（transcript 事件单源，contracts/agent-chat.ts）；
 * 本契约只管右栏工作区的节状态、产物计数与总体进度——同一状态推导，不另造真相。
 */

/** 产物计数（工作区节行）：从产物表现算（案例股/图示/课件/正文字数）。 */
export const productionSectionCounts = z.object({
  caseStocks: z.number().int().min(0),
  figures: z.number().int().min(0),
  widgets: z.number().int().min(0),
  replayWidgets: z.number().int().min(0),
  bodyChars: z.number().int().min(0),
  /** 页版页数（文章版恒 0）。 */
  deckPages: z.number().int().min(0),
})

/** 节运行状态：挂在 sections.run_status（pending|running|suspended|complete）。 */
export const productionRunStatus = z.enum(['pending', 'running', 'suspended', 'complete'])

/**
 * 教学设计（arch/05 §6「设计先于制作」）：节 Agent 动笔前写、落 sections.design，
 * 教师可见、质量复核员可读。草稿工具形状在 design-draft.ts（zod/v4），两者同步。
 */
export const sectionDesign = z.object({
  /** 本节教学目标 2~4 条。 */
  objectives: z.array(z.string().min(1).max(60)).min(2).max(4),
  /** 学员学完要带走的判断 1~3 条。 */
  takeaways: z.array(z.string().min(1).max(80)).min(1).max(3),
  /** 讲授顺序 3~7 步。 */
  flow: z.array(z.string().min(1).max(80)).min(3).max(7),
  /** 图示计划：每张先答「替正文讲了哪句话」。 */
  figures: z.array(
    z.object({
      intent: z.string().min(1).max(120),
      kind: z.enum(['keyframe', 'generated', 'diagram', 'svg']),
      subject: z.string().min(1).max(120),
    }),
  ).max(8),
  /** 互动课件计划：最多 6 项，每个对应一个学员易错判断。 */
  interactives: z.array(
    z.object({
      skill: z.string().min(1).max(120),
      controls: z.string().min(1).max(160),
      insight: z.string().min(1).max(160),
    }),
  ).max(6),
})
export type SectionDesign = z.infer<typeof sectionDesign>

export const productionSectionRow = z.object({
  /** outline 骨架节点 id（目录节，非 lesson）。 */
  sectionId: z.string().min(1),
  title: z.string(),
  order: z.number().int().min(0),
  /** 对外落库态：pending → complete（绝不部分落库）。 */
  status: productionSectionStatus,
  /** 节运行态；null = 还没进过本轮制作。 */
  runStatus: productionRunStatus.nullable(),
  /** 节级重试次数（挂起后重跑的次数）。 */
  runAttempts: z.number().int().min(0),
  /** 上次挂起/失败原因（教师可读人话）。 */
  runLastError: z.string().nullable(),
  /** 正文校验态（none 未产出 / draft 已过复检落库可预览）。 */
  bodyStatus: sectionContentBodyStatus,
  /** 本节课件格式（页版节的图示 / 课件计数恒 0，页数见 counts.deckPages）。 */
  format: coursewareFormat,
  counts: productionSectionCounts,
  /** 评审结论（submit_review 工具落）；null = 未评审。 */
  reviewVerdict: z.enum(['pass', 'needs_work']).nullable(),
  /** 质量复核结果（T12 软门禁）；null = 未复核或复核员出错。 */
  quality: sectionQuality.nullable(),
  /** 本节教学设计（节 Agent 动笔前写）；null = 还没写。 */
  design: sectionDesign.nullable(),
})

/**
 * 制作台右栏工作区视图：节状态 + 产物计数 + 课程目录树 + 总体进度。
 * 页签内容（正文 / 图示 / K线 / 课件）另经既有内容端点按节取数。
 */
export const productionWorkspaceView = z.object({
  courseId: z.string().regex(idShape.course),
  sections: z.array(productionSectionRow),
  /**
   * 课程目录树（courses.outline 口径：文本优先、jsonb 兜底）：大纲页签按
   * parentId 归拢成章/节两级树——sections 只有叶子节，层级全在这里。
   * 空数组 = 没有目录树（演示课等），前端回退平铺。
   */
  outline: z.array(outlineNodeView).default([]),
  /** 总体进度：x/y 节完成 + 百分比（工作区头部）。 */
  completed: z.number().int().min(0),
  total: z.number().int().min(0),
  pct: z.number().int().min(0).max(100),
})

export const productionWorkspaceResponse = z.object({ workspace: productionWorkspaceView })

export type ProductionSectionCounts = z.infer<typeof productionSectionCounts>
export type ProductionRunStatus = z.infer<typeof productionRunStatus>
export type ProductionSectionRow = z.infer<typeof productionSectionRow>
export type ProductionWorkspaceView = z.infer<typeof productionWorkspaceView>
export type ProductionWorkspaceResponse = z.infer<typeof productionWorkspaceResponse>

// ---------------------------------------------------------------- 失败文案的教师口径归一

/** 正文 DSL 块名的教师口径（对话流与挂起原因里不出现 ::: 指令原文）。 */
const SECTION_DSL_BLOCK_LABELS: Record<string, string> = {
  cards: '卡片块',
  think: '思考块',
  sidenote: '边注块',
  warn: '提醒块',
  board: '白板块',
  bignum: '数字块',
  cmp: '对比块',
  timeline: '时间线块',
  figure: '图示块',
  clip: '片段块',
  replay: '回放块',
  annotation: '标注块',
}

/**
 * 内部记号清理（教师可见面的最后一道）：DSL 指令（含说明文字里裸写的结束行
 * `:::`）、断言名、merge 参数、课件问题条目的序号、漏网的 snake_case 码——
 * 这些是给模型的自纠词汇。
 */
function stripInternalTokens(text: string): string {
  return text
    .replace(/:::([a-z][a-z0-9-]*)/g, (_match, name: string) => SECTION_DSL_BLOCK_LABELS[name] ?? '容器块')
    .replaceAll(':::', '结束标记')
    .replace(/（[a-z][a-zA-Z0-9]*）/g, '')
    .replace(/merge="(append|replace)"/g, (_match, mode: string) => (mode === 'append' ? '追加' : '替换'))
    .replace(/(^|[；。：\s])\d+\)\s*/g, '$1')
    .replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

/**
 * 节失败文案的教师口径（前后端同源）：内部码与工具名不进教师可见面——
 * 消息流留痕、工作区挂起原因、重试消息都先过这里。工具名换工序名、剥结构化
 * 码前缀（FATAL/REJECTED/REVIEW、失败分类码 `code: message` 的 review_pending /
 * llm_* 与断言名）；给模型的精确原因原样留在 run_last_error（重试提示词用它自纠、
 * 引擎按码分类），教师只看人话。工序名查 agent-tools.ts 的 registry。
 */
export function humanizeSectionFailure(raw: string): string {
  let text = raw
  for (const [name, label] of Object.entries(SECTION_TOOL_LABELS)) {
    text = text.replaceAll(name, label)
  }
  text = text.replace(/^(FATAL|REJECTED|REVIEW|[a-z][a-z0-9_]*): /, '')
  // 上游报错带整段 JSON 响应体：教师只看状态码与人话。
  text = text.replace(/^(上游返回 \d+)：[^\n]*/, '模型调用失败（$1）——稍后重试，连续失败请联系运营')
  // 复检拒绝行的结构化前缀：`issue_code@L12（中文说明）` → `中文说明`。
  text = text.replace(/[a-z][a-z0-9]*(?:_[a-z0-9]+)+(@L\d+)?（/g, '（')
  text = text.replaceAll('复检拒绝', '未通过检查').replaceAll('needs_work', '需返工')
  return stripInternalTokens(text)
}

// ---------------------------------------------------------------- 节级工具行的教师口径

/**
 * 教师面与模型反馈分层（arch/05 §7）：模型自纠在 Agent 形态里是正常工序，
 * 内部校验原文（REJECTED: / :::board / 断言名 / merge="append"）只进
 * agent_tool_traces 给模型；对话流的工具行只说「发生了什么」。
 * 写侧（production/agent.ts 的 toolOutcomeOf）与读侧（存量事件归一）共用这三句。
 */
export const SECTION_TOOL_REJECTED_SUMMARY = '未通过检查，已交回 Agent 修正后重试'
export const SECTION_TOOL_FATAL_SUMMARY = '连续未通过检查，本节已暂停，等待处理'
export const SECTION_TOOL_CANCELED_SUMMARY = '收到停止请求，本步未执行'
export const SECTION_TOOL_SKIPPED_SUMMARY = '本步已跳过（不算失败，继续其余产物）'

export type TeacherToolOutcome = { ok: boolean; summary: string | null }

/** SKIPPED 串的教师口径：取破折号前的原因句，指令与内部记号剥掉。 */
export function humanizeSkipped(raw: string): string {
  const body = raw.replace(/^SKIPPED:\s*/, '').split('——')[0] ?? ''
  const text = stripInternalTokens(body)
  return text.length > 0 ? `已跳过：${text}` : SECTION_TOOL_SKIPPED_SUMMARY
}

/**
 * 节级工具结果的教师视角收口：入参是工具返回串或抛出的 Error。REJECTED / FATAL
 * 只回固定短语（精确原因在 agent_tool_traces 里，模型拿它自纠）；SKIPPED 归一人话；
 * 软评审与成功串保留原意但剥内部记号；证据工具的原始 JSON 不外露。
 */
export function teacherToolOutcomeOf(output: unknown): TeacherToolOutcome {
  if (output instanceof Error) {
    const text = humanizeSectionFailure(output.message)
    return { ok: false, summary: text.length > 0 ? text : null }
  }
  if (typeof output !== 'string') return { ok: true, summary: null }
  const trimmed = output.trim()
  if (/^REJECTED:/.test(trimmed)) return { ok: false, summary: SECTION_TOOL_REJECTED_SUMMARY }
  if (/^FATAL:/.test(trimmed)) return { ok: false, summary: SECTION_TOOL_FATAL_SUMMARY }
  if (/^CANCELED:/.test(trimmed)) return { ok: true, summary: SECTION_TOOL_CANCELED_SUMMARY }
  if (/^SKIPPED:/.test(trimmed)) return { ok: true, summary: humanizeSkipped(trimmed) }
  if (/^REVIEW:/.test(trimmed)) {
    const text = humanizeSectionFailure(trimmed.replace(/^REVIEW:\s*/, ''))
    return { ok: true, summary: text.length > 0 ? text : null }
  }
  if (/^ERROR:/.test(trimmed)) {
    const text = stripInternalTokens(trimmed.replace(/^ERROR:\s*/, ''))
    return { ok: false, summary: text.length > 0 ? text : null }
  }
  if (/^[\[{]/.test(trimmed)) return { ok: true, summary: null }
  const text = stripInternalTokens(trimmed)
  return { ok: true, summary: text.length > 0 ? text : null }
}

const LEGACY_REJECTION_MARKER =
  /未通过检查|参数格式错误|正文语法错误|复检拒绝|评审放行拒绝|图示删除拒绝|产物缺少 markdown|产物不齐/
const LEGACY_INTERNAL_MARKER =
  /^(REJECTED|FATAL|SKIPPED|REVIEW):|:::|merge="|（[a-z][a-zA-Z0-9]*）|@L\d+|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/

/**
 * 存量事件的读侧归一（与写侧同规则）：老事件的工具行摘录带着内部校验原文
 * （`:::board`、断言名、`merge="append"`），读取时按当前口径收敛——失败行归短语、
 * 跳过行归人话、软评审与成功行剥内部记号；本来就干净的摘要原样返回（幂等）。
 */
export function normalizeLegacyToolSummary(summary: string | null, ok: boolean): string | null {
  if (summary === null) return null
  const trimmed = summary.trim()
  if (
    trimmed === SECTION_TOOL_REJECTED_SUMMARY ||
    trimmed === SECTION_TOOL_FATAL_SUMMARY ||
    trimmed === SECTION_TOOL_CANCELED_SUMMARY ||
    trimmed === SECTION_TOOL_SKIPPED_SUMMARY
  ) {
    return trimmed
  }
  if (/^SKIPPED:/.test(trimmed)) return humanizeSkipped(trimmed)
  if (!ok && LEGACY_REJECTION_MARKER.test(trimmed)) {
    return /连续 \d+ 次未通过检查/.test(trimmed) ? SECTION_TOOL_FATAL_SUMMARY : SECTION_TOOL_REJECTED_SUMMARY
  }
  if (!LEGACY_INTERNAL_MARKER.test(trimmed)) return summary
  const text = stripInternalTokens(humanizeSectionFailure(trimmed))
  return text.length > 0 ? text : null
}

// ---------------------------------------------------------------- 拒绝遥测码

/** 认不出结构的拒绝串按开头归类的码表（新增拒绝面时先在这里登记，报表才看得到）。 */
const REJECT_CODE_BY_HEAD: [RegExp, string][] = [
  [/^参数格式错误/, 'schema_invalid'],
  [/^正文语法错误/, 'dsl_syntax'],
  [/^正文复检拒绝/, 'dsl_validation'],
  [/^图示复检拒绝/, 'figure_validation'],
  [/^评审放行拒绝/, 'missing_products'],
  [/^图示删除拒绝/, 'figure_referenced'],
  [/产物缺少 markdown 字段/, 'draft_missing_markdown'],
]

/**
 * 拒绝原因 → 遥测码（节级指标的类型分布，arch/05 §7）：调用点显式传码的以它
 * 为准（schema 失败传 `schema:<issue.code>`），其余拒绝串按结构化前缀归类——
 * 课件问题条 `1) code（assertion）` 归 `code:assertion`，DSL/图示 issue 归 issue code，
 * 认不出的归 other。
 */
export function rejectCodesOf(reason: string): string[] {
  const trimmed = reason.trim()
  const widgetHead = /^(课件|回放课件|互动实验)复检拒绝/.exec(trimmed)
  if (widgetHead) {
    const codes = [
      ...trimmed.matchAll(/\b\d+\)\s*([a-z][a-z0-9_]*)\s*(?:（([A-Za-z][A-Za-z0-9]*)）)?/g),
    ].map((match) => (match[2] ? `${match[1]}:${match[2]}` : match[1]!))
    const unique = [...new Set(codes)]
    if (unique.length > 0) return unique
    return [widgetHead[1] === '互动实验' ? 'artifact_validation' : 'widget_assertion']
  }
  const issueCodes = [
    ...trimmed.matchAll(/\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?:@L\d+)?（/g),
  ].map((match) => match[1]!)
  if (issueCodes.length > 0) return [...new Set(issueCodes)]
  for (const [pattern, code] of REJECT_CODE_BY_HEAD) {
    if (pattern.test(trimmed)) return [code]
  }
  return ['other']
}
