import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AGENT_TOOL,
  AGENT_TOOL_LABELS,
  AGENT_TOOL_OPS,
  AGENT_TOOL_UI_HINTS,
  AGENT_TOOL_WHITELIST,
  AGENT_TOOLS,
  SECTION_TOOL_LABELS,
} from '../src/index'

/**
 * 工具 registry 收敛的金样（收敛前是散在四个文件里的手写平行表）：
 * 派生表必须与收敛前的字面值逐字一致——工序名进教师可见面、promptHint
 * 进系统提示词，文案漂移就是行为变化。
 */

test('AGENT_TOOL_LABELS 金样：对话车道工序名与收敛前逐字一致', () => {
  assert.deepEqual(AGENT_TOOL_LABELS, {
    get_plan: '读取方案',
    get_materials: '查看素材',
    draft_plan: '起草方案',
    revise_plan: '打回重起草',
    apply_tweak: '微调方案',
    ask_question: '向你确认',
    todo_write: '制定执行计划',
    get_production_status: '查看制作进度',
    stop_production: '停止制作',
    resume_production: '继续制作',
    retry_section: '重试挂起节',
  })
})

test('SECTION_TOOL_LABELS 金样：节级车道工序名（不含已移出节级的 todo_write）', () => {
  assert.deepEqual(SECTION_TOOL_LABELS, {
    write_section_design: '撰写教学设计',
    write_case_stocks: '选定案例股',
    write_figure_spec: '绘制图示',
    write_replay_widget: '生成回放课件',
    write_section_draft: '撰写正文',
    write_widgets: '生成课件',
    write_interactive_artifact: '生成互动实验',
    submit_review: '收尾自检',
    drop_figures: '清理图示',
    load_tools: '加载制作工具',
    read_skill: '查阅工艺技能',
    search_source_units: '检索素材证据',
    read_source_unit: '通读素材单元',
    list_concepts: '查看术语表',
    list_case_stocks: '查看案例股',
    list_figures: '查看已落库图示',
    list_widgets: '查看已落库课件',
    list_trading_days: '查交易日',
    preview_case_bars: '查案例行情',
    preview_kline: '预演 K 线走势',
    inspect_bars: '查看真实行情',
    list_frames: '查看可用关键帧',
    save_page: '保存课件页面',
    edit_page: '修改课件页面',
    look: '查看页面效果',
  })
})

test('AGENT_TOOL_OPS 金样：操作类别与收敛前两张表一致', () => {
  assert.deepEqual(AGENT_TOOL_OPS, {
    get_plan: 'read',
    get_materials: 'read',
    draft_plan: 'write',
    revise_plan: 'write',
    apply_tweak: 'write',
    ask_question: 'action',
    todo_write: 'write',
    get_production_status: 'read',
    stop_production: 'action',
    resume_production: 'action',
    retry_section: 'action',
    write_section_design: 'write',
    write_case_stocks: 'write',
    write_figure_spec: 'write',
    write_replay_widget: 'write',
    write_section_draft: 'write',
    write_widgets: 'write',
    write_interactive_artifact: 'write',
    submit_review: 'action',
    drop_figures: 'write',
    load_tools: 'read',
    read_skill: 'read',
    search_source_units: 'search',
    read_source_unit: 'read',
    list_concepts: 'read',
    list_case_stocks: 'read',
    list_figures: 'read',
    list_widgets: 'read',
    list_trading_days: 'read',
    preview_case_bars: 'read',
    preview_kline: 'read',
    inspect_bars: 'read',
    list_frames: 'read',
    save_page: 'write',
    edit_page: 'write',
    look: 'read',
  })
})

test('promptHint 金样：对话车道短语进系统提示词逐字不变；节级与页版工具工艺在工具 description 上，一律 null', () => {
  const chatHints = Object.entries(AGENT_TOOLS)
    .filter(([, meta]) => meta.lane === 'chat')
    .map(([name, meta]) => [name, meta.promptHint])
  assert.deepEqual(Object.fromEntries(chatHints), {
    get_plan: '读方案',
    get_materials: '列素材',
    draft_plan: '落库起草输入并触发起草',
    revise_plan: '带意见打回重起草',
    apply_tweak: '结构化微调，8 个操作',
    ask_question: '确认卡提问',
    todo_write: '任务清单卡',
    get_production_status: '读制作看板与停止点',
    stop_production: '工具边界停止制作',
    resume_production: '从停处继续',
    retry_section: '重试挂起的节',
  })
  for (const [name, meta] of Object.entries(AGENT_TOOLS)) {
    if (meta.lane === 'section' || meta.lane === 'deck') {
      assert.equal(meta.promptHint, null, `${name} 是生产工具，promptHint 应为 null`)
    }
  }
})

test('AGENT_TOOL_UI_HINTS 金样：长工序定向提示逐字不变，短工序显式 null', () => {
  assert.deepEqual(AGENT_TOOL_UI_HINTS, {
    get_plan: null,
    get_materials: null,
    draft_plan: '正在起草大纲，完成后可在右侧大纲页签逐章预览、调整',
    revise_plan: '正在按你的意见重新起草大纲，完成后右侧同步更新',
    apply_tweak: '正在按你的意见调整大纲，改完会在右侧同步',
    ask_question: null,
    get_production_status: null,
    stop_production: null,
    resume_production: null,
    retry_section: null,
    todo_write: null,
    write_section_design: '正在撰写本节教学设计（目标 / 带走的判断 / 图示与课件计划），后续产物按设计逐项制作',
    write_case_stocks: '正在为本节挑选案例股，行情图会引用它们',
    write_figure_spec: '正在准备行情图示，画好后出现在右栏图示页签',
    write_replay_widget: '正在生成 K 线回放课件，完成后出现在右栏课件页签',
    write_section_draft: '正在撰写本节正文，完成后自动出现在右栏课件页签',
    write_widgets: '正在生成交互课件，完成后出现在右栏课件页签',
    write_interactive_artifact: '正在生成本节互动实验（沙箱内运行），完成后出现在右栏课件页签',
    submit_review: '正在自检本节产物，全部通过后这一节才算完成',
    drop_figures: null,
    load_tools: null,
    read_skill: null,
    search_source_units: null,
    read_source_unit: null,
    list_concepts: null,
    list_case_stocks: null,
    list_figures: null,
    list_widgets: null,
    list_trading_days: null,
    preview_case_bars: null,
    preview_kline: null,
    inspect_bars: null,
    list_frames: null,
    save_page: '正在保存这一版课件页面，保存后能看到渲染效果',
    edit_page: null,
    look: '正在渲染课件页面（深浅色 / 窄屏 / 操作后的样子）',
  })
})

test('registry 完备性：白名单与 AGENT_TOOL 名录全部登记，派生表 key 与 registry 对齐', () => {
  for (const tools of Object.values(AGENT_TOOL_WHITELIST)) {
    for (const tool of tools) assert.ok(tool in AGENT_TOOLS, `白名单工具 ${tool} 未登记 registry`)
  }
  for (const name of Object.values(AGENT_TOOL)) {
    assert.ok(name in AGENT_TOOLS, `AGENT_TOOL 名录 ${name} 未登记 registry`)
  }
  const names = Object.keys(AGENT_TOOLS).sort()
  assert.deepEqual(Object.keys(AGENT_TOOL_OPS).sort(), names)
  assert.deepEqual(Object.keys(AGENT_TOOL_UI_HINTS).sort(), names)
  assert.deepEqual(
    Object.keys(AGENT_TOOL_LABELS).sort(),
    Object.entries(AGENT_TOOLS)
      .filter(([, meta]) => meta.lane === 'chat')
      .map(([name]) => name)
      .sort(),
  )
  assert.deepEqual(
    Object.keys(SECTION_TOOL_LABELS).sort(),
    Object.entries(AGENT_TOOLS)
      .filter(([, meta]) => meta.lane !== 'chat')
      .map(([name]) => name)
      .sort(),
  )
})
