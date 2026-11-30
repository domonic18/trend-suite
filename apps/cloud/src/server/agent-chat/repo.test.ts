import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { agentStreamResponse, agentLimits } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { ensureOpenThread, insertMessage, toMessageView } from './repo'

/**
 * 消息读写口径（arch/08 §4）：写入按契约上限统一裁剪，读入对单条坏数据降级
 * ——一行脏数据不该让整段对话读不出来。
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
  const teacher = await createAccount({
    username: `laoshi-clamp-${randomBytes(4).toString('hex')}`,
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '裁剪课')
  const thread = await ensureOpenThread(teacher.id, course.id, 'plan')
  return thread.id
}

test('写入即裁剪：超长教师输入落库时已截到契约上限', { skip }, async () => {
  const threadId = await seedThread()
  await insertMessage(threadId, 'user', { text: 'x'.repeat(agentLimits.userText + 500) })
  const rows = await query<{ payload: { text: string } }>(
    `SELECT payload FROM agent_messages WHERE thread_id = $1 ORDER BY seq DESC LIMIT 1`,
    [threadId],
  )
  assert.equal(rows[0]!.payload.text.length, agentLimits.userText)
})

test('写入即裁剪：系统事件详情不再由调用点各自 slice', { skip }, async () => {
  const threadId = await seedThread()
  await insertMessage(threadId, 'event', {
    kind: 'plan_drafted',
    detail: 'd'.repeat(900),
    level: 'info',
  })
  const rows = await query<{ payload: { detail: string } }>(
    `SELECT payload FROM agent_messages WHERE thread_id = $1 ORDER BY seq DESC LIMIT 1`,
    [threadId],
  )
  assert.equal(rows[0]!.payload.detail.length, agentLimits.eventDetail)
})

test('读路径降级：结构损坏的单条消息变成兜底事件，整段对话照常读出', { skip }, async () => {
  const threadId = await seedThread()
  await insertMessage(threadId, 'user', { text: '正常提问' })
  // 绕过写入裁剪直插一行结构损坏的数据（存量脏数据的情形）。
  await query(
    `INSERT INTO agent_messages (id, thread_id, role, payload)
     VALUES ($1, $2, 'event', $3::jsonb)`,
    [newId('agentMessage'), threadId, JSON.stringify({ kind: 'x', detail: 12345, level: 'info' })],
  )
  const rows = await query<{
    id: string
    thread_id: string
    seq: string
    role: 'user' | 'event'
    payload: Record<string, unknown>
    ai_run_id: string | null
    created_at: Date
  }>(`SELECT id, thread_id, seq, role, payload, ai_run_id, created_at
      FROM agent_messages WHERE thread_id = $1 ORDER BY seq ASC`, [threadId])
  const views = rows.map((row) => toMessageView(row))
  const bad = views[1]!
  assert.equal(bad.role, 'event')
  assert.equal((bad as { kind: string }).kind, 'message_unreadable')
  // 整帧仍能通过契约校验——以前这里直接抛，整帧 SSE 都崩。
  const snapshot = agentStreamResponse.parse({
    messages: views,
    cursor: 2,
    agentBusy: false,
    pendingQuestionId: null,
    live: null,
  })
  assert.equal(snapshot.messages.length, 2)
})
