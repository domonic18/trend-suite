import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  humanizeSectionFailure,
  humanizeSkipped,
  normalizeLegacyToolSummary,
  rejectCodesOf,
  SECTION_TOOL_FATAL_SUMMARY,
  SECTION_TOOL_REJECTED_SUMMARY,
  teacherToolOutcomeOf,
} from '../src/index'

/**
 * 节失败文案的教师口径归一（前后端同源）：对话流事件、看板挂起原因、重试消息
 * 三处教师可见面共用——内部码与工具名不外露，精确原因只留给 run_last_error。
 */

test('工具名换工序名、FATAL 前缀剥离', () => {
  const out = humanizeSectionFailure('FATAL: write_section_draft 连续 3 次复检拒绝：正文锚指向不存在的素材单元')
  assert.equal(out, '撰写正文 连续 3 次未通过检查：正文锚指向不存在的素材单元')
})

test('复检拒绝行的结构化前缀（issue_code@L12）剥成中文说明', () => {
  const out = humanizeSectionFailure('write_replay_widget 复检拒绝：replay_decision_missing@L12（回放课件缺判断点）')
  assert.equal(out, '生成回放课件 未通过检查：（回放课件缺判断点）')
})

test('生产实案：submit_review 三连拒 needs_work 全部归一', () => {
  const out = humanizeSectionFailure(
    'submit_review 连续 3 次复检拒绝：评审结论 needs_work：占位评审不通过——请修复问题产物后重新 submit_review',
  )
  assert.equal(
    out,
    '收尾自检 连续 3 次未通过检查：评审结论 需返工：占位评审不通过——请修复问题产物后重新 收尾自检',
  )
  assert.ok(!/[a-z]{2,}_[a-z]{2,}/.test(out), '不留 snake_case 内部码')
})

test('失败分类码前缀（run_last_error 的 code: message）与上游响应体不进教师可见面', () => {
  assert.equal(
    humanizeSectionFailure('review_pending: agent 运行结束但评审未放行——请检查产物齐备后重新调用 submit_review'),
    'agent 运行结束但评审未放行——请检查产物齐备后重新调用 收尾自检',
  )
  assert.equal(
    humanizeSectionFailure('llm_upstream: 上游返回 500：{"error":{"message":"injected failure"}}'),
    '模型调用失败（上游返回 500）——稍后重试，连续失败请联系运营',
  )
  assert.equal(humanizeSectionFailure('llm_timeout: 模型调用超时'), '模型调用超时')
})

// ---------------------------------------------------------------- 教师面与模型反馈分层（arch/05 §7）

test('humanizeSectionFailure 剥尽内部记号：DSL 指令、断言名、merge 参数、条目序号', () => {
  const out = humanizeSectionFailure(
    'FATAL: write_widgets 连续 3 次复检拒绝：课件复检拒绝（本批已成功落库 1 份合法课件并保留，仅修正失败项后传 merge="append" 补交即可）：共 1 条不通过；1) assertion_unproven（markersInRange） 第 2 份课件：第 2 步窗口与前一步重叠或不单调（前一止于 40，本步起于 40）',
  )
  assert.equal(out, '生成课件 连续 3 次未通过检查：课件未通过检查（本批已成功落库 1 份合法课件并保留，仅修正失败项后传 追加 补交即可）：共 1 条不通过；第 2 份课件：第 2 步窗口与前一步重叠或不单调（前一止于 40，本步起于 40）')
  assert.ok(!/:::|merge="|[a-z]{2,}_[a-z]{2,}|（[a-z][a-zA-Z0-9]*）/.test(out), '内部记号不进教师可见面')

  const board = humanizeSectionFailure('write_section_draft 复检拒绝：body_schema_failed@L17（:::board 正文须 1~500 字（得到 0））')
  assert.equal(board, '撰写正文 未通过检查：（白板块 正文须 1~500 字（得到 0））')
})

test('teacherToolOutcomeOf：REJECTED / FATAL / CANCELED 只回固定短语，精确原因不外露', () => {
  assert.deepEqual(
    teacherToolOutcomeOf('REJECTED: 参数格式错误：figures[0].unitId：应为真实素材单元 id，实际收到 "su_0123456789abcdef0"\n请按上述提示修正后重新调用 write_figure_spec。'),
    { ok: false, summary: SECTION_TOOL_REJECTED_SUMMARY },
  )
  assert.deepEqual(
    teacherToolOutcomeOf('FATAL: write_widgets 连续 3 次复检拒绝：课件复检拒绝：共 1 条不通过；1) assertion_unproven（markersInRange） …'),
    { ok: false, summary: SECTION_TOOL_FATAL_SUMMARY },
  )
  assert.deepEqual(teacherToolOutcomeOf('CANCELED: 已收到停止请求——不要再调用任何工具'), {
    ok: true,
    summary: '收到停止请求，本步未执行',
  })
  assert.deepEqual(teacherToolOutcomeOf(new Error('write_section_draft 复检拒绝：body_schema_failed@L42（:::cmp body 不是合法 JSON）')), {
    ok: false,
    summary: '撰写正文 未通过检查：（对比块 body 不是合法 JSON）',
  })
})

test('teacherToolOutcomeOf：SKIPPED 归人话、软评审与成功串剥内部记号、原始 JSON 不外露', () => {
  assert.deepEqual(teacherToolOutcomeOf('SKIPPED: 行情源不可用，本节无回放课件——正文里不要写 :::replay。'), {
    ok: true,
    summary: '已跳过：行情源不可用，本节无回放课件',
  })
  assert.equal(humanizeSkipped('SKIPPED: ——不算失败'), '本步已跳过（不算失败，继续其余产物）')
  const review = teacherToolOutcomeOf(
    'REVIEW: 2 张图示已落库但没被正文引用——在讲解对应内容处补 :::figure 块，用不上的用 drop_figures 删除：fig_0123456789abcdef（高低点依次抬升）、fig_1111222233334444（突破失败）（软评审不计熔断、不挂起）',
  )
  assert.equal(review.ok, true)
  assert.equal(review.summary, '2 张图示已落库但没被正文引用——在讲解对应内容处补 图示块 块，用不上的用 清理图示 删除：（高低点依次抬升）、（突破失败）（软评审不计熔断、不挂起）')
  assert.deepEqual(teacherToolOutcomeOf('[{"id":"su_0123456789abcdef"}]'), { ok: true, summary: null })
  assert.deepEqual(teacherToolOutcomeOf('课件 3 份已落库'), { ok: true, summary: '课件 3 份已落库' })
  assert.deepEqual(teacherToolOutcomeOf(42), { ok: true, summary: null })
})

test('normalizeLegacyToolSummary：存量事件读侧同规则归一，新短语幂等', () => {
  // 存量失败行带着内部校验原文 → 归短语（FATAL 的「连续 N 次」口径单独识别）。
  assert.equal(
    normalizeLegacyToolSummary('撰写正文 未通过检查：body_schema_failed@L17（:::board 正文须 1~500 字（得到 0））', false),
    SECTION_TOOL_REJECTED_SUMMARY,
  )
  assert.equal(
    normalizeLegacyToolSummary('生成课件 连续 3 次未通过检查：课件未通过检查：共 1 条不通过；1) （markersInRange） …', false),
    SECTION_TOOL_FATAL_SUMMARY,
  )
  // 存量 SKIPPED 行 → 人话；软评审行 → 剥内部记号保留原意。
  assert.equal(normalizeLegacyToolSummary('SKIPPED: 行情源不可用，本节无回放课件——正文里不要写 :::replay。', true), '已跳过：行情源不可用，本节无回放课件')
  assert.equal(
    normalizeLegacyToolSummary('2 张图示已落库但没被正文引用——在讲解对应内容处补 :::figure 块（软评审不计熔断、不挂起）', true),
    '2 张图示已落库但没被正文引用——在讲解对应内容处补 图示块 块（软评审不计熔断、不挂起）',
  )
  // 干净摘要原样返回；真实错误文案（非校验拒绝）不误归短语；null 透传。
  assert.equal(normalizeLegacyToolSummary('课件 3 份已落库', true), '课件 3 份已落库')
  assert.equal(normalizeLegacyToolSummary('模型调用超时', false), '模型调用超时')
  assert.equal(normalizeLegacyToolSummary(null, false), null)
  assert.equal(normalizeLegacyToolSummary(SECTION_TOOL_REJECTED_SUMMARY, false), SECTION_TOOL_REJECTED_SUMMARY)
  assert.equal(normalizeLegacyToolSummary('已跳过：行情源不可用，本节无回放课件', true), '已跳过：行情源不可用，本节无回放课件')
})

// ---------------------------------------------------------------- 拒绝遥测码

test('rejectCodesOf：课件条目归 code:assertion，DSL/图示 issue 归 issue code，其余按开头', () => {
  assert.deepEqual(
    rejectCodesOf('课件复检拒绝（本批已成功落库 1 份合法课件并保留）：共 2 条不通过；1) assertion_unproven（markersInRange） 第 4 份课件：…；2) assertion_unproven（optimalPathReachable） 第 7 份课件：…'),
    ['assertion_unproven:markersInRange', 'assertion_unproven:optimalPathReachable'],
  )
  assert.deepEqual(rejectCodesOf('正文复检拒绝：body_schema_failed@L17（:::board 正文须 1~500 字（得到 0））；body_schema_failed@L42（:::cmp body 不是合法 JSON）'), [
    'body_schema_failed',
  ])
  assert.deepEqual(rejectCodesOf('图示复检拒绝：unit_ref_unknown（keyframe「x」的 unitId=su_ghost 在本课程素材单元中不存在）'), ['unit_ref_unknown'])
  assert.deepEqual(rejectCodesOf('正文语法错误：第 3 行容器块未闭合'), ['dsl_syntax'])
  assert.deepEqual(rejectCodesOf('评审放行拒绝：产物不齐：案例股不足 2 只、图示 0 张——先把缺的产物补齐再提交评审'), ['missing_products'])
  assert.deepEqual(rejectCodesOf('互动实验复检拒绝：实验「仓位实验室」两次尝试仍不过：脚本含禁用 API'), ['artifact_validation'])
  assert.deepEqual(rejectCodesOf('图示删除拒绝：fig_a 正被正文或课件引用——先移除引用再删'), ['figure_referenced'])
  assert.deepEqual(rejectCodesOf('某个没登记过的拒绝'), ['other'])
})
