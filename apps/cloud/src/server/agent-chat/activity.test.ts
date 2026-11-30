import { test } from 'node:test'
import assert from 'node:assert/strict'
import { notifyCourseActivity, waitForCourseActivity } from './activity'

test('课程有动静时立刻醒，不等满一拍', async () => {
  const started = Date.now()
  const waiting = waitForCourseActivity('crs_动静', 5_000)
  notifyCourseActivity('crs_动静')
  await waiting
  assert.ok(Date.now() - started < 1_000, '不该等满 5 秒——那正是「发完消息半天才有反应」的成因')
})

test('别的课程的动静不唤醒本课程', async () => {
  const started = Date.now()
  const waiting = waitForCourseActivity('crs_a', 150)
  notifyCourseActivity('crs_b')
  await waiting
  assert.ok(Date.now() - started >= 100, '不该被别的课程叫醒')
})

test('没动静时到点醒（超时兜底）', async () => {
  const started = Date.now()
  await waitForCourseActivity('crs_c', 120)
  assert.ok(Date.now() - started >= 100, '到点要醒')
})
