import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DECK_HEIGHT_INITIAL, DECK_HEIGHT_MAX, DECK_HEIGHT_MIN } from '@trend-suite/contracts'
import { clampDeckHeight, parseDeckResize } from '../src/deckHost'

/** 页版宿主桥：只认 deck:resize，高度限幅，其余消息形状一律忽略。 */

test('clampDeckHeight：非有限值回初始高度，越界限幅', () => {
  assert.equal(clampDeckHeight(Number.NaN), DECK_HEIGHT_INITIAL)
  assert.equal(clampDeckHeight(Number.POSITIVE_INFINITY), DECK_HEIGHT_INITIAL)
  assert.equal(clampDeckHeight(0), DECK_HEIGHT_MIN)
  assert.equal(clampDeckHeight(-100), DECK_HEIGHT_MIN)
  assert.equal(clampDeckHeight(DECK_HEIGHT_MAX * 2), DECK_HEIGHT_MAX)
  assert.equal(clampDeckHeight(1024.2), 1025)
})

test('parseDeckResize：只收 deck:resize + 有限 height', () => {
  assert.deepEqual(parseDeckResize({ type: 'deck:resize', height: 900 }), { height: 900 })
  assert.equal(parseDeckResize({ type: 'deck:resize', height: Number.NaN }), null)
  assert.equal(parseDeckResize({ type: 'artifact:resize', height: 900 }), null)
  assert.equal(parseDeckResize({ type: 'deck:resize', height: '900' }), null)
  assert.equal(parseDeckResize(null), null)
  assert.equal(parseDeckResize('deck:resize'), null)
  assert.equal(parseDeckResize({ height: 900 }), null)
})
