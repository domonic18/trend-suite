import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sectionPrompt } from './agent'
import { renderBrief } from './brief'
import type { SectionRow } from './repo'
import { DEFERRED_TOOLS, LOAD_TOOLS_NAME } from './tool-directory'

/**
 * 节系统提示词与工艺的对齐（arch/05 §6 节级 Agent）：
 * 单提示词只承载全局规矩（节上下文、建议工作顺序、REJECTED/FATAL/CANCELED/SKIPPED
 * 处置、先查证再动笔）与工具 / 技能两个菜单；三块工艺标准（教材文风 / 图示选用 /
 * 互动课件）是技能包（server/skills），模型写对应产物前用 read_skill 读正文；
 * 产物各自的字段级工艺（DSL 容器块形状、图示模板参数、课件断言表）在 write_*
 * 工具的 description 与 schema 里（figure-draft.test.ts / widget-draft.test.ts
 * 守着「模型看得见」），提示词不得复述——两处会漂移。
 */

const SECTION: SectionRow = {
  id: 'sec_test',
  course_id: 'crs_test',
  section_id: '1-1',
  title: '趋势的定义',
  sort_order: 0,
  status: 'pending',
  run_status: 'pending',
  run_attempts: 0,
  run_last_error: null,
  run_heartbeat_at: null,
  placeholder: {},
  body_status: 'none',
  body_format: 'dsl',
  design: null,
  quality: null,
  created_at: new Date(),
  updated_at: new Date(),
}

test('节提示词带节上下文与八个产物工具的建议顺序，评审收尾', () => {
  const prompt = sectionPrompt(SECTION)
  assert.ok(prompt.includes('course_id=crs_test'), '节上下文带 course_id')
  assert.ok(prompt.includes('section_id=1-1'), '节上下文带 section_id')
  for (const tool of [
    'write_section_design',
    'write_case_stocks',
    'write_figure_spec',
    'write_replay_widget',
    'write_section_draft',
    'write_widgets',
    'write_interactive_artifact',
    'submit_review',
  ]) {
    assert.ok(prompt.includes(tool), `建议顺序提到 ${tool}`)
  }
  assert.ok(prompt.indexOf('write_section_design') < prompt.indexOf('write_case_stocks'), '教学设计先于一切产物')
  assert.ok(prompt.includes('read_source_unit'), '简报不够细时通读单元全文的工具在提示词里')
  assert.ok(prompt.includes('最后一个动作'), '评审必须收尾')
})

test('节提示词写明五类控制语义的处置（REJECTED/REVIEW/FATAL/CANCELED/SKIPPED）', () => {
  const prompt = sectionPrompt(SECTION)
  assert.ok(prompt.includes('REJECTED'), '拒绝 → 同对话自纠')
  assert.ok(/REVIEW：软评审意见（不计熔断、不挂起）/.test(prompt), '软评审 → 按意见修正后重新提交，不计熔断')
  assert.ok(prompt.includes('FATAL'), '三连拒 → 停止尝试')
  assert.ok(prompt.includes('CANCELED'), '停止 → 不再调工具')
  assert.ok(prompt.includes('SKIPPED'), '降级 → 不算失败')
})

test('节简报块拼在工序之后：课程目标 / 位置 / 绑定单元 / 概念术语', () => {
  const brief = renderBrief({
    courseTitle: '趋势总论',
    goal: '建立趋势的基本判断框架',
    chapterTitle: '第一章 趋势的定义',
    index: 1,
    total: 10,
    prevTitle: null,
    nextTitle: '高低点序列',
    units: [
      {
        id: 'su_abc',
        startMs: 0,
        endMs: 45000,
        teachingPoints: ['趋势由高低点序列刻画'],
        visualDesc: '讲师手绘趋势线',
        chartType: 'line',
        frameIds: ['frm_1'],
        excerpt: '趋势是价格运行的方向……',
      },
    ],
    concepts: [{ name: '趋势', aliases: ['方向'], definition: '价格的运行方向' }],
    glossary: [{ term: '级别', note: '观察周期' }],
  })
  assert.ok(brief.includes('课程：《趋势总论》'), '简报带课程名')
  assert.ok(brief.includes('课程目标：建立趋势的基本判断框架'), '简报带课程目标')
  assert.ok(brief.includes('第 1 / 10 节'), '简报带节序号')
  assert.ok(brief.includes('所属章「第一章 趋势的定义」'), '简报带章名')
  assert.ok(brief.includes('下一节「高低点序列」'), '简报带下一节')
  assert.ok(brief.includes('- [su_abc] 0:00~0:45'), '简报带绑定单元与时间码')
  assert.ok(brief.includes('趋势由高低点序列刻画'), '简报带教学要点')
  assert.ok(brief.includes('关键帧：frm_1'), '简报带关键帧 id')
  assert.ok(brief.includes('趋势（又称：方向）：价格的运行方向'), '简报带概念与别名')
  assert.ok(brief.includes('级别：观察周期'), '简报带术语')
  assert.equal(renderBrief(null), '', '简报缺席给空串')

  const prompt = sectionPrompt(SECTION, undefined, undefined, brief)
  const BRIEF_HEAD = '本节简报（方案批准时就算好的上下文'
  assert.ok(prompt.indexOf(BRIEF_HEAD) > prompt.indexOf('工序参考'), '简报在工序块之后')
  assert.ok(prompt.indexOf(BRIEF_HEAD) < prompt.indexOf('全部产物落库'), '简报在收尾句之前')
  assert.ok(!sectionPrompt(SECTION).includes(BRIEF_HEAD), '无简报时不拼简报块（工序里只是提到「读本节简报」）')
})

test('节提示词带技能菜单（工艺标准是技能包、不常驻）：紧随工具菜单、收尾句之前', () => {
  const prompt = sectionPrompt(SECTION)
  assert.ok(prompt.includes('技能菜单'), '带技能菜单块')
  for (const id of ['section-style', 'section-figures', 'section-interactives']) {
    assert.ok(prompt.includes(`- ${id} — `), `菜单列出 ${id}`)
  }
  assert.ok(prompt.includes('read_skill'), '写对应产物前先 read_skill 读正文')
  const TOOL_MENU_HEAD = '工具菜单（以下重型写工具默认折叠'
  const SKILL_MENU_HEAD = '技能菜单（工艺标准按需查阅'
  assert.ok(prompt.indexOf(TOOL_MENU_HEAD) < prompt.indexOf(SKILL_MENU_HEAD), '技能菜单紧随工具菜单')
  assert.ok(prompt.indexOf(SKILL_MENU_HEAD) < prompt.indexOf('全部产物落库'), '技能菜单在收尾句之前')

  const withBrief = sectionPrompt(SECTION, undefined, undefined, '本节简报（方案批准时就算好的上下文）\n课程：《趋势总论》')
  assert.ok(withBrief.indexOf('本节简报（方案批准时就算好的上下文') < withBrief.indexOf(SKILL_MENU_HEAD), '简报（本节数据）在技能菜单之前')

  assert.ok(prompt.includes('写正文前 read_skill 读 section-style'), '工序第一步写明读技能的时机')
  assert.ok(prompt.includes('按对应技能写到能通过评审'), '一次成稿按对应技能自查')
  assert.ok(!prompt.includes('教材文风规范（正文按此口径写'), '文风正文不常驻（在技能包 section-style）')
  assert.ok(!prompt.includes('图示选用（按教学设计的图示计划逐张做'), '图示正文不常驻（在技能包 section-figures）')
  assert.ok(!prompt.includes('想不出否定理由就是错项选得不好'), '课件出题五问正文不常驻（在技能包 section-interactives）')
})

test('思考纪律块置尾：排在收尾句之后、带字数上限，旧中段纪律行不再重复', () => {
  const prompt = sectionPrompt(SECTION)
  const closingAt = prompt.indexOf('全部产物落库')
  const disciplineAt = prompt.indexOf('思考纪律（每轮最优先）')
  assert.ok(closingAt > 0 && disciplineAt > closingAt, '思考纪律块在收尾句之后')
  assert.ok(prompt.includes('思考不超过 300 字'), '带字数上限')
  assert.ok(prompt.trimEnd().endsWith('思考不超过 300 字。'), '以思考纪律块收尾')
  assert.equal(prompt.split('思考纪律').length - 1, 1, '思考纪律只出现一处（旧中段行已删）')
  assert.ok(!prompt.includes('再抄一遍只是烧 token'), '旧中段思考纪律行已删')
})

test('节提示词不再要求节 Agent 调 todo_write（总执行计划由引擎维护）', () => {
  const prompt = sectionPrompt(SECTION)
  assert.ok(!prompt.includes('todo_write'), '节提示词不出现 todo_write')
  assert.ok(!prompt.includes('待办清单'), '节提示词不要求节内自拟待办清单')
})

test('节提示词不复述产物字段工艺（形状在工具 schema，避免两处漂移）', () => {
  const prompt = sectionPrompt(SECTION)
  assert.ok(!prompt.includes('leftCount'), '图示模板参数不抄进散文')
  assert.ok(!prompt.includes(':::think 与 :::warn 必带 title'), '容器块必填属性在工具 description')
  assert.ok(!prompt.includes('answerUnique'), '课件断言名在工具 description')
})

test('重试时提示词带上一轮失败原因（checkpointer 续跑前的针对性修正）', () => {
  const prompt = sectionPrompt(SECTION, 'write_section_draft 连续 3 次复检拒绝：正文引用了不存在的图示')
  assert.ok(prompt.includes('上一轮运行未完成'), '失败提示块存在')
  assert.ok(prompt.includes('write_section_draft 连续 3 次复检拒绝'), '失败原因喂回')
  assert.ok(prompt.includes('已落库的产物不丢'), '覆盖写语义')
})

test('首轮提示词没有失败块', () => {
  const prompt = sectionPrompt(SECTION)
  assert.ok(!prompt.includes('上一轮运行未完成'))
})

test('节提示词带工具菜单（折叠写工具一行一个）并写明先 load_tools 加载', () => {
  const prompt = sectionPrompt(SECTION)
  assert.ok(prompt.includes('工具菜单'), '带工具菜单块')
  for (const name of DEFERRED_TOOLS) {
    assert.ok(prompt.includes(`- ${name} — `), `菜单列出 ${name}`)
  }
  assert.ok(prompt.includes(LOAD_TOOLS_NAME), '规矩要求写工具前先 load_tools')
  assert.ok(prompt.includes('写工具默认折叠'), '规矩写明写工具默认折叠')
  assert.ok(prompt.indexOf('本节简报') < prompt.indexOf('工具菜单') || !prompt.includes('本节简报（方案'), '菜单在简报之后（无简报时位置在工序之后）')
  assert.ok(prompt.indexOf('工具菜单（以下重型写工具默认折叠') < prompt.indexOf('技能菜单（工艺标准按需查阅'), '工具菜单在技能菜单之前')
  assert.ok(!prompt.includes('todo_write'), '工具菜单不出现 todo_write')
})
