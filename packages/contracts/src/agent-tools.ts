import { z } from 'zod'
import type { AgentToolOp } from './agent-chat'

/**
 * 工具元数据单一 registry（唯一真相源）：对话车道与节级车道的全部工具在
 * 此登记——工序名（教师口径）、操作类别、提示词短语、UI 定向提示。
 * 加一个工具 = 加一条登记，漏填字段是编译错误，不靠人肉同步平行表。
 *
 * 车道差异是数据不是分支：两车道共用工具若工序名不同，label 为对话车道名，
 * sectionLabel 登记节级名；其余 sectionLabel 为 null。
 */

/**
 * deck = 页版生产车道（arch/05 §6.2）：与文章版（section）并列的一条节级车道，
 * 工具不混用——页版作者写整叠页、亲眼看过才交稿，不进文章版的渐进披露目录。
 */
export type AgentToolLane = 'chat' | 'shared' | 'section' | 'deck'

export type AgentToolMeta = {
  lane: AgentToolLane
  /** 对话车道工序名（纯节级工具即节级名）。 */
  label: string
  /** 共用工具的节级工序名（与 label 不同时登记）；null = 同 label。 */
  sectionLabel: string | null
  /** 活动行的操作类别：读 / 写 / 检索 / 动作——前端按类别挑图标。 */
  op: AgentToolOp
  /** 系统提示词里的一句话说明；节级工具的工艺在工具 description 上，为 null。 */
  promptHint: string | null
  /** live 在途静默 ≥2.5s 的定向提示（产物完成后去哪）；null = 保持「正在处理」。 */
  uiHint: string | null
}

export const AGENT_TOOLS = {
  // ---- 对话车道（AGENT_TOOL 名录）
  get_plan: { lane: 'chat', label: '读取方案', sectionLabel: null, op: 'read', promptHint: '读方案', uiHint: null },
  get_materials: { lane: 'chat', label: '查看素材', sectionLabel: null, op: 'read', promptHint: '列素材', uiHint: null },
  draft_plan: {
    lane: 'chat',
    label: '起草方案',
    sectionLabel: null,
    op: 'write',
    promptHint: '落库起草输入并触发起草',
    uiHint: '正在起草大纲，完成后可在右侧大纲页签逐章预览、调整',
  },
  revise_plan: {
    lane: 'chat',
    label: '打回重起草',
    sectionLabel: null,
    op: 'write',
    promptHint: '带意见打回重起草',
    uiHint: '正在按你的意见重新起草大纲，完成后右侧同步更新',
  },
  apply_tweak: {
    lane: 'chat',
    label: '微调方案',
    sectionLabel: null,
    op: 'write',
    promptHint: '结构化微调，8 个操作',
    uiHint: '正在按你的意见调整大纲，改完会在右侧同步',
  },
  ask_question: { lane: 'chat', label: '向你确认', sectionLabel: null, op: 'action', promptHint: '确认卡提问', uiHint: null },
  get_production_status: {
    lane: 'chat',
    label: '查看制作进度',
    sectionLabel: null,
    op: 'read',
    promptHint: '读制作看板与停止点',
    uiHint: null,
  },
  stop_production: {
    lane: 'chat',
    label: '停止制作',
    sectionLabel: null,
    op: 'action',
    promptHint: '工具边界停止制作',
    uiHint: null,
  },
  resume_production: { lane: 'chat', label: '继续制作', sectionLabel: null, op: 'action', promptHint: '从停处继续', uiHint: null },
  retry_section: { lane: 'chat', label: '重试挂起节', sectionLabel: null, op: 'action', promptHint: '重试挂起的节', uiHint: null },
  todo_write: {
    lane: 'chat',
    label: '制定执行计划',
    sectionLabel: null,
    op: 'write',
    promptHint: '任务清单卡',
    uiHint: null,
  },
  // ---- 节级车道（八产物 + 图示清理 + 证据工具）
  write_section_design: {
    lane: 'section',
    label: '撰写教学设计',
    sectionLabel: null,
    op: 'write',
    promptHint: null,
    uiHint: '正在撰写本节教学设计（目标 / 带走的判断 / 图示与课件计划），后续产物按设计逐项制作',
  },
  write_case_stocks: {
    lane: 'section',
    label: '选定案例股',
    sectionLabel: null,
    op: 'write',
    promptHint: null,
    uiHint: '正在为本节挑选案例股，行情图会引用它们',
  },
  write_figure_spec: {
    lane: 'section',
    label: '绘制图示',
    sectionLabel: null,
    op: 'write',
    promptHint: null,
    uiHint: '正在准备行情图示，画好后出现在右栏图示页签',
  },
  write_replay_widget: {
    lane: 'section',
    label: '生成回放课件',
    sectionLabel: null,
    op: 'write',
    promptHint: null,
    uiHint: '正在生成 K 线回放课件，完成后出现在右栏课件页签',
  },
  write_section_draft: {
    lane: 'section',
    label: '撰写正文',
    sectionLabel: null,
    op: 'write',
    promptHint: null,
    uiHint: '正在撰写本节正文，完成后自动出现在右栏课件页签',
  },
  write_widgets: {
    lane: 'section',
    label: '生成课件',
    sectionLabel: null,
    op: 'write',
    promptHint: null,
    uiHint: '正在生成交互课件，完成后出现在右栏课件页签',
  },
  write_interactive_artifact: {
    lane: 'section',
    label: '生成互动实验',
    sectionLabel: null,
    op: 'write',
    promptHint: null,
    uiHint: '正在生成本节互动实验（沙箱内运行），完成后出现在右栏课件页签',
  },
  submit_review: {
    lane: 'section',
    label: '收尾自检',
    sectionLabel: null,
    op: 'action',
    promptHint: null,
    uiHint: '正在自检本节产物，全部通过后这一节才算完成',
  },
  // 孤儿图清理（落库未被引用的图示）：产物整理动作，瞬时完成无在途提示。
  drop_figures: { lane: 'section', label: '清理图示', sectionLabel: null, op: 'write', promptHint: null, uiHint: null },
  // 节级工具渐进披露的加载器：常驻可见，按查询或工具名展开默认折叠的写工具。
  load_tools: { lane: 'section', label: '加载制作工具', sectionLabel: null, op: 'read', promptHint: null, uiHint: null },
  // 工艺技能包查阅：常驻可见，按 id 读技能正文（写对应产物前先读）。
  read_skill: { lane: 'section', label: '查阅工艺技能', sectionLabel: null, op: 'read', promptHint: null, uiHint: null },
  // ---- 节级只读证据工具：读类短工序，不打扰
  search_source_units: { lane: 'section', label: '检索素材证据', sectionLabel: null, op: 'search', promptHint: null, uiHint: null },
  read_source_unit: { lane: 'section', label: '通读素材单元', sectionLabel: null, op: 'read', promptHint: null, uiHint: null },
  list_concepts: { lane: 'section', label: '查看术语表', sectionLabel: null, op: 'read', promptHint: null, uiHint: null },
  list_case_stocks: { lane: 'section', label: '查看案例股', sectionLabel: null, op: 'read', promptHint: null, uiHint: null },
  list_figures: { lane: 'section', label: '查看已落库图示', sectionLabel: null, op: 'read', promptHint: null, uiHint: null },
  list_widgets: { lane: 'section', label: '查看已落库课件', sectionLabel: null, op: 'read', promptHint: null, uiHint: null },
  list_trading_days: { lane: 'section', label: '查交易日', sectionLabel: null, op: 'read', promptHint: null, uiHint: null },
  preview_case_bars: { lane: 'section', label: '查案例行情', sectionLabel: null, op: 'read', promptHint: null, uiHint: null },
  preview_kline: { lane: 'section', label: '预演 K 线走势', sectionLabel: null, op: 'read', promptHint: null, uiHint: null },
  // ---- 页版生产车道（arch/05 §6.2）：作者工具 + 眼睛。案例股与证据工具复用节级登记。
  inspect_bars: {
    lane: 'deck',
    label: '查看真实行情',
    sectionLabel: null,
    op: 'read',
    promptHint: null,
    uiHint: null,
  },
  list_frames: {
    lane: 'deck',
    label: '查看可用关键帧',
    sectionLabel: null,
    op: 'read',
    promptHint: null,
    uiHint: null,
  },
  save_page: {
    lane: 'deck',
    label: '保存课件页面',
    sectionLabel: null,
    op: 'write',
    promptHint: null,
    uiHint: '正在保存这一版课件页面，保存后能看到渲染效果',
  },
  edit_page: { lane: 'deck', label: '修改课件页面', sectionLabel: null, op: 'write', promptHint: null, uiHint: null },
  look: {
    lane: 'deck',
    label: '查看页面效果',
    sectionLabel: null,
    op: 'read',
    promptHint: null,
    uiHint: '正在渲染课件页面（深浅色 / 窄屏 / 操作后的样子）',
  },
} as const satisfies Record<string, AgentToolMeta>

export type RegisteredToolName = keyof typeof AGENT_TOOLS

const entries = Object.entries(AGENT_TOOLS) as [RegisteredToolName, AgentToolMeta][]

/** 对话车道工序名表：tool_call 写入时解析进 label，前端只渲染 label——内部工具名不进教师可见面。 */
export const AGENT_TOOL_LABELS: Record<string, string> = Object.fromEntries(
  entries.filter(([, meta]) => meta.lane === 'chat' || meta.lane === 'shared').map(([name, meta]) => [name, meta.label]),
)

/** 节级车道工序名表（同源口径）：文章版八产物 + 页版作者工具 + 证据工具。 */
export const SECTION_TOOL_LABELS: Record<string, string> = Object.fromEntries(
  entries.filter(([, meta]) => meta.lane === 'section' || meta.lane === 'deck' || meta.lane === 'shared').map(([name, meta]) => [
    name,
    meta.sectionLabel ?? meta.label,
  ]),
)

/** 操作类别表（两车道同名工具同类别，无需分车道）。 */
export const AGENT_TOOL_OPS: Record<string, AgentToolOp> = Object.fromEntries(
  entries.map(([name, meta]) => [name, meta.op]),
)

/** UI 定向提示表（前端 hintOf 按工具名查）。 */
export const AGENT_TOOL_UI_HINTS: Record<string, string | null> = Object.fromEntries(
  entries.map(([name, meta]) => [name, meta.uiHint]),
)

// ---------------------------------------------------------------- 工具接口只读目录契约（运营台需求 §5）

export const toolCatalogSource = z.enum(['builtin', 'mcp'])
export type ToolCatalogSource = z.infer<typeof toolCatalogSource>

export const toolCatalogLane = z.enum([
  'chat_plan',
  'chat_production',
  'shared',
  'section_write',
  'section_read',
  'deck',
  'mcp',
])
export type ToolCatalogLane = z.infer<typeof toolCatalogLane>

export const toolCatalogItemView = z.object({
  name: z.string().min(1),
  label: z.string().min(1),
  sectionLabel: z.string().nullable(),
  source: toolCatalogSource,
  lane: toolCatalogLane,
  group: z.string().min(1),
  op: z.enum(['read', 'write', 'search', 'action']),
  description: z.string(),
  promptHint: z.string().nullable(),
  uiHint: z.string().nullable(),
  inputSchema: z.record(z.string(), z.unknown()),
  mcpServerId: z.string().nullable().default(null),
  mcpServerName: z.string().nullable().default(null),
  mcpLanes: z.array(z.enum(['chat', 'section'])).default([]),
  exposedByMcpServer: z.boolean().default(false),
})

export type ToolCatalogItemView = z.infer<typeof toolCatalogItemView>

export const toolCatalogResponse = z.object({
  items: z.array(toolCatalogItemView),
  groups: z.array(z.string()),
})

export type ToolCatalogResponse = z.infer<typeof toolCatalogResponse>
