import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ActivityRow } from './fold-events'
import { groupActivities, groupKey, modelOfGroup } from './group-activities'

/**
 * 活动行聚合（渲染层）：读取类工具跨标签互聚「查阅课程资料」，其余工具按
 * 人话标签归族；思考一行一族；在途行独占、收口后再并进聚合。
 */

let seq = 0

function row(partial: Partial<ActivityRow> = {}): ActivityRow {
  seq += 1
  return {
    key: `row_${String(seq).padStart(4, '0')}`,
    kind: 'tool',
    label: '读取素材',
    op: 'read',
    argsSummary: null,
    resultSummary: null,
    detail: null,
    status: 'ok',
    durationMs: 1000,
    callId: null,
    live: false,
    ...partial,
  }
}

const think = (seconds: number): ActivityRow =>
  row({ kind: 'thinking', label: `思考 ${seconds} 秒`, op: null, durationMs: seconds * 1000 })

test('groupKey：读取类跨标签同族，其余工具按标签，思考一族，在途独占', () => {
  assert.equal(groupKey(row({ op: 'read', label: '读取素材' })), 'read')
  assert.equal(groupKey(row({ op: 'read', label: '翻看大纲' })), 'read', '不同 label 的读取行仍同族')
  assert.equal(groupKey(row({ op: 'write', label: '写正文' })), 'tool:写正文')
  assert.equal(groupKey(row({ op: 'action', label: '合成视频' })), 'tool:合成视频')
  assert.equal(groupKey(think(3)), 'thinking')
  const running = row({ status: 'running' })
  assert.ok(groupKey(running).startsWith('live:'), '在途行独占一族')
})

test('read 跨工具聚合：相邻不同标签的读取行聚成「已查阅课程资料 N 次」', () => {
  const groups = groupActivities([
    row({ label: '读取素材' }),
    row({ label: '翻看大纲', durationMs: 2000 }),
    row({ label: '写正文', op: 'write' }),
  ])
  assert.equal(groups.length, 2, '两条读取行一族、写入行一族')
  const read = modelOfGroup(groups[0]!)
  assert.equal(read.label, '已查阅课程资料 2 次')
  assert.equal(read.durationMs, 3000, '族内合计耗时')
  assert.equal(read.status, 'ok')
  assert.ok(read.detail?.kind === 'rows', '聚合行展开 = 逐条平铺')
})

test('单条读取行不聚合名：仍用自身标签「已读取素材」', () => {
  const model = modelOfGroup([row({ label: '读取素材', argsSummary: '· 3 个文件' })])
  assert.equal(model.label, '已读取素材')
  assert.equal(model.argsSummary, '· 3 个文件')
  assert.equal(model.durationMs, null, '单条不显示合计耗时')
})

test('running 行独占一族；收口后并入后续聚合', () => {
  const running = row({ label: '读取素材', status: 'running' })
  const groups = groupActivities([row({ label: '翻看大纲' }), running])
  assert.equal(groups.length, 2, '在途行不并入前面的读取族')
  assert.equal(modelOfGroup(groups[1]!).status, 'running')
  const after = groupActivities([row({ label: '翻看大纲' }), row({ label: '读取素材', status: 'ok' })])
  assert.equal(after.length, 1, '收口后同族互聚')
})

test('思考聚合计数：相邻思考行成「已思考 N 次」+ 合计秒数', () => {
  const groups = groupActivities([think(3), think(5)])
  assert.equal(groups.length, 1)
  const model = modelOfGroup(groups[0]!)
  assert.equal(model.label, '已思考 2 次')
  assert.equal(model.durationMs, 8000)
})

test('聚合族带失败计数：混入失败行时族标红并显示「k 次失败」', () => {
  const groups = groupActivities([
    row({ label: '读取素材' }),
    row({ label: '翻看大纲', status: 'err', resultSummary: '文件不存在' }),
  ])
  const read = modelOfGroup(groups[0]!)
  assert.equal(read.status, 'err')
  assert.equal(read.errText, '1 次失败')
})

test('聚合行展开的逐条行：单条模型仍用自身标签（read 单条不聚合名）', () => {
  const groups = groupActivities([row({ label: '读取素材' }), row({ label: '翻看大纲' })])
  const detail = modelOfGroup(groups[0]!).detail
  assert.ok(detail?.kind === 'rows')
  const first = modelOfGroup([detail.rows[0]!])
  assert.equal(first.label, '已读取素材', '展开后的单条行不显示族名')
})
