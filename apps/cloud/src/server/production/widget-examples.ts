/**
 * write_widgets 描述里的合规范文（arch/06 §9「范文与校验同源」）。
 * 生产实案（2026-12，两节挂起）：描述只列断言名不给形状，模型把终点选项
 * 写成字符串 "null"/"/"——形状指引必须放在模型看得见的地方。
 * widget-examples.test.ts 钉死「范文过草稿契约 + 断言全绿 + 进了工具描述」，
 * 契约一变范文必跟着变，描述永不失配。
 */
export const BRANCHING_SCENARIO_EXAMPLE_JSON = JSON.stringify({
  type: 'branching-scenario',
  citations: ['su_0123456789abcdef'],
  assertions: { graphAcyclic: true, allPathsTerminate: true, optimalPathReachable: true, feedbackNonEmpty: true },
  scenario: '股价放量突破平台后，你会怎么操作？',
  entryId: 'n1',
  optimalPath: ['n1', 'n2'],
  nodes: [
    {
      id: 'n1',
      prompt: '日线放量突破平台，你的选择是？',
      options: [
        { label: '等回踩确认再买', next: 'n2', feedback: '等回踩确认，是更稳的做法' },
        { label: '立刻满仓追入', next: 'n3', feedback: '追高有假突破的风险' },
      ],
    },
    {
      id: 'n2',
      prompt: '回踩平台不破，怎么处理？',
      options: [{ label: '按计划分批买入', next: null, feedback: '计划执行，止损位清晰' }],
    },
    {
      id: 'n3',
      prompt: '追入后跌破平台，怎么处理？',
      options: [{ label: '坚决止损离场', next: null, feedback: '止损纪律优先于侥幸' }],
    },
  ],
})
