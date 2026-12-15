import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { resyncKickoffOf, resyncProgressOf, retryKindOf } from './resync'
import { findSection, saveSectionDesign, seedProduction } from './repo'

/**
 * 重试对账（arch/05 §7 失败分级）：失败分类决定对话处置——评审未放行续跑旧对话，
 * LLM 侧失败换新对话；新对话的首条用户消息是从库装配的已落库产物清单。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'

before(async () => {
  if (url) await resetTestDatabase()
})
after(async () => {
  if (url) await query('DISCARD ALL').catch(() => undefined)
})

// ---------------------------------------------------------------- 纯函数（不连库）

test('retryKindOf：首轮 / 评审未放行续跑对话；LLM 侧码与不带码的意外错误换新对话', () => {
  assert.equal(retryKindOf(null), 'continue', '首轮没有失败原因')
  assert.equal(retryKindOf(undefined), 'continue')
  assert.equal(retryKindOf(''), 'continue')
  assert.equal(
    retryKindOf('review_pending: agent 运行结束但评审未放行——请检查产物齐备后重新调用 submit_review'),
    'continue',
    '模型行为类失败：对话连续性有用',
  )
  for (const code of ['llm_upstream', 'llm_timeout', 'llm_network', 'llm_truncated', 'llm_bad_json', 'llm_internal', 'model_not_configured']) {
    assert.equal(retryKindOf(`${code}: something broke`), 'fresh', `${code} 是 LLM 侧失败`)
  }
  assert.equal(retryKindOf('Error: 对话状态未知'), 'fresh', '不带分类码的错误一律换新对话')
  assert.equal(retryKindOf('review_pending_but_malformed'), 'fresh', '只认「code: 」前缀，不做子串匹配')
})

// ---------------------------------------------------------------- 落库清单

test('resyncProgressOf：按库里的产物状态逐行报「已写 / 未写」，教学设计带全文缩进', { skip }, async () => {
  const teacher = await createAccount({ username: `resync-${randomBytes(4).toString('hex')}`, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(teacher.id, '对账课')
  await seedProduction(course.id, [{ sectionId: '1-1', title: '趋势的定义', order: 0 }])
  const courseId = course.id
  const sectionId = '1-1'

  const empty = await resyncProgressOf(courseId, sectionId)
  for (const line of ['- 教学设计：未写', '- 案例股：未写', '- 图示：未写', '- 回放课件：未写', '- 课件：未写', '- 互动实验：未写', '- 正文：未写']) {
    assert.ok(empty.split('\n').includes(line), `空节逐行报未写：${line}`)
  }
  assert.ok(!/- \S+：已写/.test(empty), '空节没有任何已写')

  const section = await findSection(courseId, sectionId)
  assert.ok(section)
  await saveSectionDesign(section.id, {
    objectives: ['说清趋势的定义', '会按高低点序列判断方向'],
    takeaways: ['先定级别再看方向'],
    flow: ['趋势的定义', '高低点序列', '实例'],
    figures: [{ intent: '看到高低点依次抬升', kind: 'keyframe', subject: 'su_x@30' }],
    interactives: [{ skill: '判断级别混看', controls: '切换日线/周线', insight: '同段行情不同级别方向不同' }],
  })
  const designed = await resyncProgressOf(courseId, sectionId)
  const lines = designed.split('\n')
  assert.equal(lines[0], '- 教学设计：已写', '设计行报已写')
  assert.equal(lines[1], '  - 教学目标：说清趋势的定义；会按高低点序列判断方向', '设计全文缩进两格（行首不再是「- 名：」）')
  assert.ok(lines.includes('- 图示：未写'), '其余产物照实报未写')

  const kickoff = await resyncKickoffOf(courseId, sectionId)
  assert.match(kickoff, /^上一轮运行未完成，本轮接着做。/, '重试 kickoff 是模板渲染')
  assert.ok(kickoff.includes('- 教学设计：已写'), '清单拼进 kickoff')
  assert.match(kickoff, /全部落库后 submit_review。$/)

  assert.equal(await resyncProgressOf(courseId, '9-9'), '（节不存在）', '节不存在不抛错')
})
