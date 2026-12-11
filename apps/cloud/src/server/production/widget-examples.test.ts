import { test } from 'node:test'
import assert from 'node:assert/strict'
import { batchWidgetDraftList } from '@trend-suite/contracts'
import { proveAssertions } from '../content/widgets/assertions'
import { materializeWidget } from '../content/widgets/materialize'
import { buildSectionTools, SectionRunContext, WRITE_WIDGETS_DESCRIPTION } from './tools'
import { BRANCHING_SCENARIO_EXAMPLE_JSON } from './widget-examples'

/**
 * 范文与校验同源（arch/06 §9）：工具描述里的范文必须永远合规——
 * 过草稿契约、物化成 spec、必带断言全绿、且确实写在 write_widgets 描述里。
 * 契约或断言一变，这里先红，范文必跟着变，描述永不失配。
 * （生产实案 2026-12：描述无形状指引，模型把终点写成字符串 "null"，
 * 三次自纠脱靶、两节挂起——范文就是那次事故的形状指引。）
 */

test('branching-scenario 范文：过草稿契约 + 断言全绿 + 进了工具描述', () => {
  const draft = JSON.parse(BRANCHING_SCENARIO_EXAMPLE_JSON)

  const parsed = batchWidgetDraftList.safeParse({ widgets: [draft] })
  assert.ok(parsed.success, `范文不合草稿契约：${JSON.stringify(parsed.error?.issues)}`)

  const materialized = materializeWidget(draft)
  assert.ok(materialized.spec, `范文物化失败：${JSON.stringify(materialized.issues)}`)

  // branching 四条断言全是纯图检查，不依赖课程数据——空依赖即可全绿。
  const proven = proveAssertions(materialized.spec, {
    terms: [],
    units: new Map(),
    figureIds: new Set(),
    barsByCode: new Map(),
  })
  assert.deepEqual(proven.issues, [], `范文断言不成立：${JSON.stringify(proven.issues)}`)
  assert.equal(proven.proofs.length, 4)

  assert.ok(
    WRITE_WIDGETS_DESCRIPTION.includes(BRANCHING_SCENARIO_EXAMPLE_JSON),
    '范文没有进 write_widgets 描述——模型看不见的指引等于不存在',
  )
})

test('引用门卫经工具层到达模型：坏样本在工具调用当场被拒，批语带字段定位与修法', async () => {
  const ctx = new SectionRunContext({
    section: { course_id: 'c1', section_id: 'n1' } as never,
    jobId: 'j1',
  })
  const tool = buildSectionTools(ctx, null).find((item) => item.name === 'write_widgets')
  assert.ok(tool)
  const bad = {
    widgets: [
      {
        type: 'branching-scenario',
        citations: ['su_0123456789abcdef'],
        assertions: { graphAcyclic: true },
        scenario: 'x',
        entryId: 'n1',
        optimalPath: ['n1'],
        nodes: [
          { id: 'n1', prompt: 'x', options: [{ label: 'x', next: 'null', feedback: 'x' }] },
          { id: 'n2', prompt: 'x', options: [{ label: 'x', next: null, feedback: 'x' }] },
        ],
      },
    ],
  }
  // 工具 schema 拒绝 = 模型自纠的导航（langgraph 把该错误原样回给模型，不烧复检拒绝预算）。
  await assert.rejects(() => tool.invoke({ product: bad }), (err: Error) => {
    const message = String(err.message)
    assert.match(message, /不是本课件已定义的节点 id/)
    assert.match(message, /JSON null/)
    assert.match(message, /nodes\[0\]\.options\[0\]\.next/)
    assert.doesNotMatch(message, /有环/)
    return true
  })
})
