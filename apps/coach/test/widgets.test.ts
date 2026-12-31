import assert from 'node:assert/strict'
import test from 'node:test'
import type { StudentFigure, WidgetView } from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import {
  inlineLabKeys,
  inlineReplayCodes,
  labWidgetsByKey,
  listedWidgets,
  replayWidgetsByCode,
  widgetFiguresOf,
} from '../src/client/lib/widgets.js'

const BODY = ['正文。', '', ':::replay code=600519 caption="逐根回放"', ':::'].join('\n')
const LAB_BODY = [
  '正文。',
  '',
  ':::lab key=Trend_Maze caption="筹码迷局"',
  ':::',
  '',
  ':::lab key=second-one',
  ':::',
].join('\n')

function widget(type: string, code: string | null, id = 'wid_0000000000000001'): WidgetView {
  return { id, type, code } as unknown as WidgetView
}

test('图示视图：签名 url 与内联 svg 都原样透传', () => {
  const raster: StudentFigure = {
    id: 'fig_0123456789abcdef',
    url: 'https://cloud.example/v1/media/figure/fig_0123456789abcdef',
    svg: null,
    alt: '趋势结构',
    caption: '趋势结构与回撤节奏',
  }
  const vector: StudentFigure = {
    id: 'fig_fedcba9876543210',
    url: null,
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>',
    alt: '示意',
    caption: null,
  }
  const map = widgetFiguresOf([raster, vector])
  assert.deepEqual(map.get(raster.id), {
    id: raster.id,
    caption: raster.caption,
    url: raster.url,
    svg: null,
  })
  assert.deepEqual(map.get(vector.id), {
    id: vector.id,
    caption: null,
    url: null,
    svg: vector.svg,
  })
})

test(':::replay 内联 code 提取；无正文为空集合', () => {
  const codes = inlineReplayCodes(parseDsl(BODY, 2))
  assert.deepEqual([...codes], ['600519'])
  assert.equal(inlineReplayCodes(null).size, 0)
})

test('内联回放只认 bar-replay-decision 且 code 命中正文 :::replay', () => {
  const inline = widget('bar-replay-decision', '600519', 'wid_0000000000000001')
  const otherReplay = widget('bar-replay-decision', '000001', 'wid_0000000000000002')
  const sameCodeOtherType = widget('interactive-artifact', '600519', 'wid_0000000000000003')
  const byCode = replayWidgetsByCode(parseDsl(BODY, 2), [inline, otherReplay, sameCodeOtherType])
  assert.deepEqual([...byCode.keys()], ['600519'])
  assert.equal(byCode.get('600519'), inline)
})

test(':::lab 内联 key 归一提取；无正文为空集合', () => {
  const keys = inlineLabKeys(parseDsl(LAB_BODY, 3))
  assert.deepEqual([...keys].sort(), ['second-one', 'trend-maze'])
  assert.equal(inlineLabKeys(null).size, 0)
})

test('内联实验只认 interactive-artifact 且归一 key 命中正文 :::lab', () => {
  const inline = widget('interactive-artifact', 'trend_maze', 'wid_0000000000000001')
  const otherLab = widget('interactive-artifact', 'other-lab', 'wid_0000000000000002')
  const sameKeyOtherType = widget('bar-replay-decision', 'trend-maze', 'wid_0000000000000003')
  const byKey = labWidgetsByKey(parseDsl(LAB_BODY, 3), [inline, otherLab, sameKeyOtherType])
  assert.deepEqual([...byKey.keys()], ['trend-maze'])
  assert.equal(byKey.get('trend-maze'), inline)
})

test('单列课件不重复列已被正文 :::replay 内联的回放课件', () => {
  const inline = widget('bar-replay-decision', '600519', 'wid_0000000000000001')
  const otherReplay = widget('bar-replay-decision', '000001', 'wid_0000000000000002')
  const quiz = widget('mcq-quiz', null, 'wid_0000000000000003')
  const artifact = widget('interactive-artifact', 'trend-maze', 'wid_0000000000000004')
  const listed = listedWidgets(parseDsl(BODY, 2), [inline, otherReplay, quiz, artifact])
  assert.deepEqual(
    listed.map((item) => item.id),
    ['wid_0000000000000002', 'wid_0000000000000003', 'wid_0000000000000004'],
  )
  assert.equal(listedWidgets(null, [inline, quiz]).length, 2)
})

test('单列课件不重复列正文 :::lab 内联的实验，且回放与实验按 type 分桶不互串', () => {
  const body = [BODY, '', LAB_BODY].join('\n')
  const replay = widget('bar-replay-decision', '600519', 'wid_0000000000000001')
  const inlineLab = widget('interactive-artifact', 'trend_maze', 'wid_0000000000000002')
  const otherLab = widget('interactive-artifact', 'other-lab', 'wid_0000000000000003')
  const sameReplayCodeOtherType = widget('interactive-artifact', '600519', 'wid_0000000000000004')
  const sameLabKeyOtherType = widget('bar-replay-decision', 'trend-maze', 'wid_0000000000000005')
  const quiz = widget('mcq-quiz', null, 'wid_0000000000000006')
  const listed = listedWidgets(parseDsl(body, 3), [
    replay,
    inlineLab,
    otherLab,
    sameReplayCodeOtherType,
    sameLabKeyOtherType,
    quiz,
  ])
  assert.deepEqual(
    listed.map((item) => item.id),
    ['wid_0000000000000003', 'wid_0000000000000004', 'wid_0000000000000005', 'wid_0000000000000006'],
  )
})
