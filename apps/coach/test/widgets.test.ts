import assert from 'node:assert/strict'
import test from 'node:test'
import type { StudentFigure, WidgetView } from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import {
  inlineReplayCodes,
  listedWidgets,
  replayWidgetsByCode,
  widgetFiguresOf,
} from '../src/client/widgets.js'

const BODY = ['正文。', '', ':::replay code=600519 caption="逐根回放"', ':::'].join('\n')

function widget(type: string, code: string | null, id = 'wid_0000000000000001'): WidgetView {
  return { id, type, code } as unknown as WidgetView
}

test('图示视图：签名 url 原样保留，svg 置空', () => {
  const figure: StudentFigure = {
    id: 'fig_0123456789abcdef',
    url: 'https://cloud.example/v1/media/figure/fig_0123456789abcdef',
    alt: '趋势结构',
    caption: '趋势结构与回撤节奏',
  }
  const map = widgetFiguresOf([figure])
  assert.deepEqual(map.get(figure.id), {
    id: figure.id,
    caption: figure.caption,
    url: figure.url,
    svg: null,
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
