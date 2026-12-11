import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { AGENT_EVENT_KIND, AGENT_NOTE_KIND } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { ensureCourseThread, insertEvent, listEventsFrom } from '@/server/agent-runtime/repo'
import {
  armCourseActivity,
  closeActivityBridge,
  notifyCourseActivity,
  startActivityBridge,
} from './activity'

/**
 * 统一事件后端的「到达」面单测（arch/08 §3）：进程内直推的键隔离与
 * 闩锁语义纯内存钉死；LISTEN 桥的跨进程到达用真库验证（NOTIFY 唤醒
 * 且唤醒后行必可见——通知事务提交后才投递）。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')

// ---------------------------------------------------------------- 进程内直推（纯内存）

test('课程有动静时立刻醒，不等满一拍', async () => {
  const arm = armCourseActivity('crs_动静', null)
  const started = Date.now()
  const waiting = arm.wait(5_000)
  notifyCourseActivity('crs_动静')
  await waiting
  assert.ok(Date.now() - started < 1_000, '不该等满 5 秒——那正是「发完消息半天才有反应」的成因')
})

test('arm 与 wait 之间到达的动静不丢（闩锁：先登记后快照的窗口）', async () => {
  const arm = armCourseActivity('crs_闩锁', 'thr_闩锁')
  notifyCourseActivity('crs_闩锁') // 动静先到（如快照查询期间）
  const started = Date.now()
  await arm.wait(5_000) // wait 后挂上也必须立即返回
  assert.ok(Date.now() - started < 1_000, '先到的动静被闩锁吃掉了')
})

test('线程已登记时课程键照旧唤醒（web 直推与线程键并存）', async () => {
  const arm = armCourseActivity('crs_双键', 'thr_双键')
  const started = Date.now()
  const waiting = arm.wait(5_000)
  notifyCourseActivity('crs_双键')
  await waiting
  assert.ok(Date.now() - started < 1_000)
})

test('别的课程的动静不唤醒本课程', async () => {
  const arm = armCourseActivity('crs_a', null)
  const started = Date.now()
  const waiting = arm.wait(150)
  notifyCourseActivity('crs_b')
  await waiting
  assert.ok(Date.now() - started >= 100, '不该被别的课程叫醒')
})

test('没动静时到点醒（超时兜底）', async () => {
  const arm = armCourseActivity('crs_c', null)
  const started = Date.now()
  await arm.wait(120)
  assert.ok(Date.now() - started >= 100, '到点要醒')
})

test('cancel 让挂起的 wait 立即返回（断开不等满一拍）', async () => {
  const arm = armCourseActivity('crs_撤销', null)
  const started = Date.now()
  const waiting = arm.wait(5_000)
  arm.cancel()
  await waiting
  assert.ok(Date.now() - started < 1_000, '撤销后还等满一拍')
})

// ---------------------------------------------------------------- LISTEN 桥（DB：真 NOTIFY）

let threadId = ''
let courseId = ''
before(async () => {
  if (!url) return
  await resetTestDatabase()
  const teacher = await createAccount({
    username: `laoshi-act-${randomBytes(4).toString('hex')}`,
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '事件桥单测课')
  courseId = course.id
  const thread = await ensureCourseThread(course.id, 'plan')
  threadId = thread!.id
})

after(async () => {
  await closeActivityBridge()
})

test('LISTEN 桥：insertEvent 落库即 NOTIFY 唤醒 arm，且唤醒后行必可见', { skip }, async () => {
  await startActivityBridge({ force: true })
  const arm = armCourseActivity(courseId, threadId)
  const started = Date.now()
  await insertEvent(threadId, AGENT_EVENT_KIND.note, {
    noteKind: AGENT_NOTE_KIND.planApproved,
    text: '桥钉死：这一行落库即广播',
    level: 'ok',
    sectionId: null,
    sectionTitle: null,
    retryable: false,
  })
  await arm.wait(5_000)
  const elapsed = Date.now() - started
  assert.ok(elapsed < 3_000, `该被 NOTIFY 叫醒而不是等满兜底拍（${elapsed}ms）`)
  const events = await listEventsFrom(threadId, 0)
  assert.equal(events.length, 1, 'NOTIFY 事务提交后才投递——唤醒后的快照必然读得到这一行')
})
