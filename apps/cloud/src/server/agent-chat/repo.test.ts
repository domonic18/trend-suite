import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { agentStreamResponse, agentLimits } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { ensureOpenThread, insertEvent, listEventsFrom, toEventView, type AgentEventRow } from './repo'

/**
 * 事件读写口径（arch/08 v9 §2）：写入按契约上限统一裁剪，读入对单条坏数据降级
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
  await insertEvent(threadId, 'user_message', { text: 'x'.repeat(agentLimits.userText + 500) })
  const rows = await query<{ payload: { text: string } }>(
    `SELECT payload FROM agent_events WHERE thread_id = $1 ORDER BY seq DESC LIMIT 1`,
    [threadId],
  )
  assert.equal(rows[0]!.payload.text.length, agentLimits.userText)
})

test('写入即裁剪：系统留痕文本不再由调用点各自 slice', { skip }, async () => {
  const threadId = await seedThread()
  await insertEvent(threadId, 'note', {
    noteKind: 'plan_drafted',
    text: 'd'.repeat(900),
    level: 'info',
    sectionId: null,
    sectionTitle: null,
    retryable: false,
  })
  const rows = await query<{ payload: { text: string } }>(
    `SELECT payload FROM agent_events WHERE thread_id = $1 ORDER BY seq DESC LIMIT 1`,
    [threadId],
  )
  assert.equal(rows[0]!.payload.text.length, agentLimits.noteText)
})

test('读路径降级：结构损坏的单条事件变成兜底留痕，整段对话照常读出', { skip }, async () => {
  const threadId = await seedThread()
  await insertEvent(threadId, 'user_message', { text: '正常提问' })
  // 绕过写入裁剪直插一行结构损坏的数据（存量脏数据的情形）。
  await query(
    `INSERT INTO agent_events (id, thread_id, kind, payload)
     VALUES ($1, $2, 'note', $3::jsonb)`,
    [newId('agentEvent'), threadId, JSON.stringify({ text: 12345, level: 'info' })],
  )
  const rows = await query<AgentEventRow>(
    `SELECT id, thread_id, seq, run_id, kind, payload, ai_run_id, created_at
     FROM agent_events WHERE thread_id = $1 ORDER BY seq ASC`,
    [threadId],
  )
  const views = rows.map((row) => toEventView(row))
  const bad = views[1]!
  assert.equal(bad.kind, 'note')
  assert.match('text' in bad ? bad.text : '', /无法解析/)
  // 整帧仍能通过契约校验——以前这里直接抛，整帧 SSE 都崩。
  const snapshot = agentStreamResponse.parse({
    events: views,
    cursor: 2,
    alive: false,
    pendingAskId: null,
    live: null,
  })
  assert.equal(snapshot.events.length, 2)
})

test('增量游标：listEventsFrom 按 seq 升序取 cursor 之后的事件', { skip }, async () => {
  const threadId = await seedThread()
  for (const text of ['一', '二', '三']) {
    await insertEvent(threadId, 'user_message', { text })
  }
  const all = await listEventsFrom(threadId, 0)
  assert.equal(all.length, 3)
  const afterFirst = await listEventsFrom(threadId, Number(all[0]!.seq))
  assert.equal(afterFirst.length, 2)
  assert.equal(afterFirst[0]!.payload.text, '二')
})

test('写入即广播：insertEvent 同语句 pg_notify，payload=thread_id（LISTEN 钉死）', { skip }, async () => {
  const threadId = await seedThread()
  const listener = new pg.Client({ connectionString: url! })
  await listener.connect()
  try {
    await listener.query('LISTEN agent_events')
    const notified = new Promise<string | null>((resolve) =>
      listener.once('notification', (msg) => resolve(msg.payload ?? null)),
    )
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), 3_000)
    })
    await insertEvent(threadId, 'user_message', { text: 'notify 钉死' })
    const payload = await Promise.race([notified, timeout])
    clearTimeout(timer)
    assert.equal(payload, threadId, 'NOTIFY 要带 thread_id，且写入提交后到达')
  } finally {
    await listener.end().catch(() => undefined)
  }
})
