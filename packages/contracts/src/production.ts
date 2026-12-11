import { z } from 'zod'
import { idShape } from './ids'
import { productionSectionStatus } from './enums'
import { sectionContentBodyStatus } from './content'
import { outlineNodeView } from './plans'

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
   * parentId 归拢成篇/章/课时树——sections 只有叶子节，层级全在这里。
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
 * 码前缀（issue_code@L12 与断言名）；给模型的精确原因原样留在 run_last_error
 * （重试提示词用它自纠），教师只看人话。
 */
/**
 * 节级工具的教师口径工序名（唯一真相源）：tool_call 事件写入时解析进 label，
 * 失败文案归一时把工具名换成人话——内部工具名不进教师可见面。
 * 六产物工具 + 只读证据工具 + todo_write（节级 Agent 自拟待办清单）。
 */
export const SECTION_TOOL_LABELS: Record<string, string> = {
  todo_write: '更新待办清单',
  write_case_stocks: '选定案例股',
  write_figure_spec: '绘制图示',
  write_replay_widget: '生成回放课件',
  write_section_draft: '撰写正文',
  write_widgets: '生成课件',
  submit_review: '收尾自检',
  search_source_units: '检索素材证据',
  list_concepts: '查看术语表',
  list_case_stocks: '查看案例股',
  list_figures: '查看已落库图示',
  list_widgets: '查看已落库课件',
  list_trading_days: '查交易日',
}

export function humanizeSectionFailure(raw: string): string {
  let text = raw
  for (const [name, label] of Object.entries(SECTION_TOOL_LABELS)) {
    text = text.replaceAll(name, label)
  }
  text = text.replace(/^(FATAL|REJECTED): /, '')
  // 复检拒绝行的结构化前缀：`issue_code@L12（中文说明）` → `中文说明`。
  text = text.replace(/[a-z][a-z0-9]*(?:_[a-z0-9]+)+(@L\d+)?（/g, '（')
  return text.replaceAll('复检拒绝', '未通过检查').replaceAll('needs_work', '需返工')
}
