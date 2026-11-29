import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitSseFrames } from './sse'

/**
 * SSE 帧解析（arch/08 §3）：分帧错了整段对话会静默停更，
 * 而浏览器里没法直接测流解析——所以拆成纯函数在这里守。
 */

test('按空行切帧，data 拼成一段', () => {
  const { frames, rest } = splitSseFrames('event: agent\ndata: {"a":1}\n\ndata: {"b":2}\n\n')
  assert.equal(frames.length, 2)
  assert.equal(frames[0]!.data, '{"a":1}')
  assert.equal(frames[1]!.data, '{"b":2}')
  assert.equal(rest, '')
})

test('收不全的帧留在 rest 里等下一块', () => {
  const { frames, rest } = splitSseFrames('data: {"a":1}\n\ndata: {"b":')
  assert.equal(frames.length, 1)
  assert.equal(frames[0]!.data, '{"a":1}')
  assert.equal(rest, 'data: {"b":')
})

test('\\r\\n 算行结束符（规范三种都合法）', () => {
  const { frames } = splitSseFrames('id: 7\r\ndata: {"a":1}\r\n\r\n')
  assert.equal(frames.length, 1)
  assert.equal(frames[0]!.id, '7')
  assert.equal(frames[0]!.data, '{"a":1}')
})

test('末尾孤立的 \\r 暂不判定：它可能是 \\r\\n 的前半截', () => {
  // 单独一个 \r 结尾的帧必须等下一块字节才能确定是不是行结束——
  // 提前当成行结束会把一帧腰斩成两半（JSON 解析失败，整帧被丢）。
  const first = splitSseFrames('id: 7\rdata: {"a":1}\r\r')
  assert.equal(first.frames.length, 0)
  const second = splitSseFrames(`${first.rest}x`)
  assert.equal(second.frames.length, 1)
  assert.equal(second.frames[0]!.data, '{"a":1}')
})

test('跨块的 \\r\\n 不被切成两个空行', () => {
  // 第一块以 \r 结尾（\r\n 的前半截），第二块补上 \n
  const first = splitSseFrames('data: {"a":1}\r')
  assert.equal(first.frames.length, 0)
  const second = splitSseFrames(`${first.rest}\n\n`)
  assert.equal(second.frames.length, 1)
  assert.equal(second.frames[0]!.data, '{"a":1}')
})

test('心跳注释行不算帧', () => {
  const { frames } = splitSseFrames(': hb\n\ndata: {"a":1}\n\n')
  assert.equal(frames.length, 1)
  assert.equal(frames[0]!.data, '{"a":1}')
})

test('id 字段取帧 id（断线重连按它续传）', () => {
  const { frames } = splitSseFrames('id: 42\ndata: {"a":1}\n\n')
  assert.equal(frames[0]!.id, '42')
  assert.equal(splitSseFrames('data: {"a":1}\n\n').frames[0]!.id, null)
})

test('多行 data 以换行相接；冒号后只吃一个空格', () => {
  const { frames } = splitSseFrames('data: {"a":\ndata: 1}\n\n')
  assert.equal(frames[0]!.data, '{"a":\n1}')
})

test('没有 data 的帧被丢弃（id-only 帧不触发解析）', () => {
  const { frames } = splitSseFrames('id: 3\n\ndata: {"a":1}\n\n')
  assert.equal(frames.length, 1)
  assert.equal(frames[0]!.data, '{"a":1}')
})
