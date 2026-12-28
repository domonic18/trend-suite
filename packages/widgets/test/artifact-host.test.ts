import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ARTIFACT_HEIGHT_INITIAL, ARTIFACT_HEIGHT_MAX, ARTIFACT_HEIGHT_MIN } from '@trend-suite/contracts'
import { clampArtifactHeight, hostThemeOf, parseArtifactResize, readArtifactVars } from '../src/artifactHost'

/**
 * 互动实验宿主的纯函数（arch/06 §11.1）：高度限幅、桥消息解析、主题与变量读取。
 * ArtifactWidget 只做接线，判定逻辑全在这里。
 */

test('clampArtifactHeight：限幅 180~1280，非有限值回落初始高度，向上取整', () => {
  assert.equal(clampArtifactHeight(100), ARTIFACT_HEIGHT_MIN)
  assert.equal(clampArtifactHeight(5000), ARTIFACT_HEIGHT_MAX)
  assert.equal(clampArtifactHeight(417.2), 418)
  assert.equal(clampArtifactHeight(Number.NaN), ARTIFACT_HEIGHT_INITIAL)
  assert.equal(clampArtifactHeight(Number.POSITIVE_INFINITY), ARTIFACT_HEIGHT_INITIAL)
  assert.equal(clampArtifactHeight(320), ARTIFACT_HEIGHT_INITIAL)
})

test('parseArtifactResize：只认 artifact:resize 且 height 为有限数字', () => {
  assert.deepEqual(parseArtifactResize({ type: 'artifact:resize', height: 480 }), { height: 480 })
  assert.equal(parseArtifactResize({ type: 'artifact:resize', height: '480' }), null)
  assert.equal(parseArtifactResize({ type: 'artifact:resize', height: Number.NaN }), null)
  assert.equal(parseArtifactResize({ type: 'artifact:theme', height: 480 }), null)
  assert.equal(parseArtifactResize('artifact:resize'), null)
  assert.equal(parseArtifactResize(null), null)
})

test('hostThemeOf：最近 [data-wb-theme] 祖先为 dark 才算深色，其余按浅色', () => {
  const dark = { closest: () => ({ getAttribute: () => 'dark' }) } as unknown as Element
  const light = { closest: () => ({ getAttribute: () => 'light' }) } as unknown as Element
  const none = { closest: () => null } as unknown as Element
  assert.equal(hostThemeOf(dark), 'dark')
  assert.equal(hostThemeOf(light), 'light')
  assert.equal(hostThemeOf(none), 'light')
  assert.equal(hostThemeOf(null), 'light')
  // 没有 data-wb-theme 节点时退回系统偏好；节点上有明确值时系统偏好不覆盖。
  assert.equal(hostThemeOf(none, true), 'dark')
  assert.equal(hostThemeOf(light, true), 'light')
})

test('readArtifactVars：只取非空值；无计算样式环境（SSR / 测试）返回空', () => {
  assert.deepEqual(readArtifactVars(null), {})
  assert.deepEqual(readArtifactVars({} as Element), {})
})
