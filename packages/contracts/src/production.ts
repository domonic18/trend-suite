import { z } from 'zod'
import { idShape } from './ids'
import { productionSectionStatus } from './enums'
import { sectionContentBodyStatus } from './content'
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
  /** 互动课件计划：每个对应一个学员易错判断。 */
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
  return text.replaceAll('复检拒绝', '未通过检查').replaceAll('needs_work', '需返工')
}
