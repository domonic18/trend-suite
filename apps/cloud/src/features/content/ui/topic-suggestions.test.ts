import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickThree, TOPIC_SUGGESTIONS } from './topic-suggestions'

/** 推荐选题：随机不重复、exclude 生效、池子耗尽时有多少给多少。 */

test('pickThree 恰好 3 条且互不重复、都在预置池里', () => {
  for (let round = 0; round < 20; round++) {
    const picked = pickThree()
    assert.equal(picked.length, 3)
    assert.equal(new Set(picked).size, 3, '批内不重复')
    for (const topic of picked) assert.ok(TOPIC_SUGGESTIONS.includes(topic))
  }
})

test('exclude 生效：上一批展示过的不再出现', () => {
  const first = pickThree()
  const second = pickThree(first)
  for (const topic of second) assert.ok(!first.includes(topic), '换一批与上一批无交集')
})

test('exclude 排到只剩少数时有多少给多少（不炸不重复）', () => {
  const exclude = TOPIC_SUGGESTIONS.slice(0, TOPIC_SUGGESTIONS.length - 1)
  const picked = pickThree([...exclude])
  assert.equal(picked.length, 1)
  assert.equal(new Set(picked).size, 1)
})

test('全排除时返回空数组', () => {
  assert.deepEqual(pickThree([...TOPIC_SUGGESTIONS]), [])
})
