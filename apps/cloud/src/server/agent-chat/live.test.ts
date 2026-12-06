import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { insertMessage } from './repo'
import { clearLiveTurn, LiveTurnPublisher, mergeLiveTurns, productionLiveKey, readLiveTurn, writeLiveTurn } from './live'

/**
 * 「进行中」轮次的跨进程运输（arch/08 §3）：worker 写、web 读，同一行。
 *
 * 这一层错了的表现是「界面一直停在 Agent 正在工作…」或「结束后气泡不消失」，
 * 且不报错——所以连过期判定也一起钉住。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')

before(async () => {
  if (!url) return
  await resetTestDatabase()
})

async function seedThread(): Promise<string> {
  const username = `laoshi-live-${randomBytes(4).toString('hex')}`
  const teacher = await createAccount({ username, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(teacher.id, '进行中课')
  const threadId = newId('thread')
  await query(
    `INSERT INTO agent_threads (id, course_id, phase, status, created_by)
     VALUES ($1, $2, 'plan', 'open', $3)`,
    [threadId, course.id, teacher.id],
  )
  await insertMessage(threadId, 'user', { text: '在吗' })
  return threadId
}

test('live 行：写入即读回（累积态），删后归 null', { skip }, async () => {
  const threadId = await seedThread()
  assert.equal(await readLiveTurn(threadId), null, '还没写时没有进行中状态')

  await writeLiveTurn(threadId, {
    text: '好的，我来',
    thinking: '先看看方案',
    tools: [{ name: 'get_plan', argsSummary: '', latencyMs: null, status: 'running' }],
  })
  const live = await readLiveTurn(threadId)
  assert.ok(live)
  assert.equal(live.text, '好的，我来')
  assert.equal(live.thinking, '先看看方案')
  assert.equal(live.tools.length, 1)
  assert.equal(live.tools[0]!.status, 'running')
  assert.ok(live.updatedAt.length > 0)

  // 累积态：再写一次是覆盖同一行，不是追加
  await writeLiveTurn(threadId, {
    text: '好的，我来查方案',
    thinking: '先看看方案',
    tools: [],
  })
  const again = await readLiveTurn(threadId)
  assert.equal(again?.text, '好的，我来查方案')

  await clearLiveTurn(threadId)
  assert.equal(await readLiveTurn(threadId), null, '轮次收口后进行中状态消失')
})

test('live 行：超期未更新视为过期（worker 崩了不留脏气泡）', { skip }, async () => {
  const threadId = await seedThread()
  await writeLiveTurn(threadId, { text: '半截回复', thinking: '', tools: [] })
  // 把 updated_at 拨到 40 秒前（过期阈值 30s）
  await query(`UPDATE agent_live_turns SET updated_at = now() - interval '40 seconds' WHERE thread_id = $1`, [
    threadId,
  ])
  assert.equal(await readLiveTurn(threadId), null, '过期行不再呈现')
})

test('发布器：节流写、工具先「进行中」后「完成」、收口删行', { skip }, async () => {
  const threadId = await seedThread()
  const publisher = new LiveTurnPublisher(threadId, 0)
  publisher.addText('你好')
  publisher.addThinking('想一下')
  publisher.startTool('run_1', 'get_plan', '')
  // 节流间隔为 0：每次 tick 都写
  await publisher.tick()
  const running = await readLiveTurn(threadId)
  assert.equal(running?.text, '你好')
  assert.equal(running?.thinking, '想一下')
  assert.equal(running?.tools[0]?.status, 'running')

  publisher.endTool('run_1', 'ok', 120)
  await publisher.tick()
  const done = await readLiveTurn(threadId)
  assert.equal(done?.tools[0]?.status, 'ok')
  assert.equal(done?.tools[0]?.latencyMs, 120)

  await publisher.close()
  assert.equal(await readLiveTurn(threadId), null, '收口后进行中状态消失')
  assert.equal(publisher.text, '你好', '收口后仍能读到本轮正文（落最终消息用）')
  assert.equal(publisher.thinking, '想一下')
})

// ---------------------------------------------------------------- 双行合并（arch/08 §6）

test('生产行键：与对话行同 thread 不同键，互不覆盖', () => {
  assert.notEqual(productionLiveKey('thr_x'), 'thr_x')
  assert.match(productionLiveKey('thr_x'), /^thr_x#/)
})

test('双行合并：一边不存在原样返回另一边；两边都在拼接且工具保尾', () => {
  const chat = {
    text: '回答教师提问',
    thinking: '想一想',
    tools: [{ name: 'get_plan', argsSummary: '', latencyMs: 5, status: 'ok' as const }],
    updatedAt: '2026-12-06T00:00:01.000Z',
  }
  const production = {
    text: '【1-1 认识趋势】选定案例股',
    thinking: '【1-1 认识趋势】先查案例',
    tools: [
      { name: 'list_case_stocks', argsSummary: '', latencyMs: 8, status: 'ok' as const },
      { name: 'write_case_stocks', argsSummary: '1-1 认识趋势 · 3 只', latencyMs: 900, status: 'running' as const },
    ],
    updatedAt: '2026-12-06T00:00:02.000Z',
  }
  assert.equal(mergeLiveTurns(chat, null), chat)
  assert.equal(mergeLiveTurns(null, production), production)

  const merged = mergeLiveTurns(chat, production)
  assert.ok(merged)
  assert.match(merged.text, /回答教师提问/)
  assert.match(merged.text, /【1-1 认识趋势】/)
  assert.equal(merged.thinking.includes('想一想'), true)
  assert.equal(merged.tools.length, 3, '工具按到达序拼接')
  assert.equal(merged.updatedAt, '2026-12-06T00:00:02.000Z', '取两边最新的更新时刻')
})
