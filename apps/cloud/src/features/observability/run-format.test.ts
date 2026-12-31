import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  formatRunDuration,
  isRunLive,
  parseLane,
  parseStatus,
  runLaneTone,
  runStatusTone,
} from './run-format'

test('耗时：未结束 / 毫秒 / 秒 / 分秒', () => {
  assert.equal(formatRunDuration(null), '进行中')
  assert.equal(formatRunDuration(872), '872 ms')
  assert.equal(formatRunDuration(1500), '1.5 s')
  assert.equal(formatRunDuration(59_999), '60.0 s')
  assert.equal(formatRunDuration(60_000), '1m 0s')
  assert.equal(formatRunDuration(125_400), '2m 5s')
})

test('状态语义色：完成绿 / 失败红 / 进行中蓝 / 等待黄 / 已停止灰', () => {
  assert.deepEqual(
    (['running', 'done', 'failed', 'waiting', 'stopped'] as const).map(runStatusTone),
    ['info', 'success', 'danger', 'warn', 'neutral'],
  )
})

test('车道语义色：三条车道各不相同', () => {
  const tones = (['plan_chat', 'prod_chat', 'section'] as const).map(runLaneTone)
  assert.equal(new Set(tones).size, 3)
})

test('轮询条件：进行中与等待处理算在途', () => {
  assert.equal(isRunLive('running'), true)
  assert.equal(isRunLive('waiting'), true)
  assert.equal(isRunLive('done'), false)
  assert.equal(isRunLive('failed'), false)
  assert.equal(isRunLive('stopped'), false)
})

test('URL 参数：合法值原样返回，非法值丢弃', () => {
  assert.equal(parseLane('section'), 'section')
  assert.equal(parseLane('prod_chat'), 'prod_chat')
  assert.equal(parseLane('unknown'), undefined)
  assert.equal(parseLane(null), undefined)
  assert.equal(parseStatus('waiting'), 'waiting')
  assert.equal(parseStatus('done'), 'done')
  assert.equal(parseStatus(''), undefined)
})
