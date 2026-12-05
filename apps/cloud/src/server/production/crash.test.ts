import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { approvePlan } from '@/server/content/plans/service'
import { buildSkeleton, parseOutline } from '@/server/content/plans/outline'
import { glossaryOf, validateConceptMap } from '@/server/content/plans/concepts'
import * as plansRepo from '@/server/content/plans/repo'
import { createModelEntry, updateTaskBinding } from '@/server/models/service'
import { listSections } from './repo'
import { startMockLlm, mockUnitIdFor, type MockLlm } from './mock-llm'
import { startMockQuotes, type MockQuotes } from '@/server/content/quotes/mock-quotes'

/**
 * 验收③ 杀进程续跑（节级 Agent 形态）：独立 worker 进程跑到一半 SIGKILL，重启后
 * 孤儿 running 节被重置回 pending 整节续跑（同一 checkpointer 线程：对话历史里
 * 已成功的工具不重做），崩溃前已完成的节原样不动。
 * WORKER_RECLAIM_STALE_SECS=2 注入缩小的心跳超时，避免等真实 120 秒。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

const CREDENTIAL_KEY = randomBytes(32).toString('base64url')
process.env.CREDENTIAL_ENCRYPTION_KEY = CREDENTIAL_KEY
process.env.MEDIA_STORAGE = 'local'

const mock: MockLlm = await startMockLlm()
const quotesMock: MockQuotes = await startMockQuotes()
// 子 worker 继承本进程 env：行情源指向 mock，不打真实网络。
process.env.MARKET_QUOTES_BASE_URL = quotesMock.url
const cloudRoot = path.resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..')

let child: ChildProcess | null = null
let workerOutput = ''
after(async () => {
  if (child?.pid && child.exitCode === null) child.kill('SIGKILL')
  await mock.close()
  await quotesMock.close()
})

before(async () => {
  if (url) await resetTestDatabase()
  const entry = await createModelEntry({
    name: '崩溃续跑模型',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'openai',
    model: 'test-model',
    baseUrl: mock.url,
    apiKey: 'sk-test-key',
  })
  await updateTaskBinding({ task: 'content.section_agent', primaryModelId: entry.id, backupModelId: null })
})

const OUTLINE_TEXT = ['第一篇 总论', '第一章 什么是趋势', '1. 趋势的定义', '2. 级别的概念'].join('\n')

async function spawnWorker(): Promise<ChildProcess> {
  workerOutput = ''
  const proc = spawn('node', ['--conditions=react-server', '--import', 'tsx', 'src/worker.ts'], {
    cwd: cloudRoot,
    env: {
      ...process.env,
      DATABASE_URL: url ?? '',
      CREDENTIAL_ENCRYPTION_KEY: CREDENTIAL_KEY,
      MEDIA_STORAGE: 'local',
      APP_ROLE: 'worker',
      WORKER_RECLAIM_STALE_SECS: '2',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  proc.stdout?.on('data', (chunk: Buffer) => {
    workerOutput += chunk.toString('utf8')
  })
  proc.stderr?.on('data', (chunk: Buffer) => {
    workerOutput += chunk.toString('utf8')
  })
  return proc
}

async function waitFor(
  label: string,
  cond: () => Promise<boolean>,
  timeoutMs = 60_000,
  stepMs = 300,
): Promise<void> {
  const started = Date.now()
  for (;;) {
    if (await cond()) return
    if (Date.now() - started > timeoutMs) {
      throw new Error(`等待超时（${label}）；worker 输出尾部：${workerOutput.slice(-2000)}`)
    }
    await new Promise((resolve) => setTimeout(resolve, stepMs))
  }
}

test('验收③ 杀进程续跑：SIGKILL 后重启，孤儿节整节续跑、已完成的节不动', { skip }, async () => {
  const teacher = await createAccount({ username: `crash-${randomBytes(4).toString('hex')}`, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(teacher.id, '崩溃课')
  const outline = parseOutline(OUTLINE_TEXT)
  const { skeleton } = buildSkeleton(
    outline,
    outline.nodes.map((node) => ({ nodeId: node.id, matchScore: 0.9 })),
  )
  const normalized = validateConceptMap({
    concepts: [{ name: '趋势', aliases: [], definition: '价格运行方向' }],
    edges: [],
  })
  await plansRepo.insertPlan({
    id: newId('plan'),
    courseId: course.id,
    version: await plansRepo.nextPlanVersion(course.id),
    status: 'draft',
    origin: 'initial',
    createdBy: teacher.id,
    skeleton,
    conceptMap: normalized.conceptMap,
    glossary: glossaryOf(normalized.conceptMap),
    sectionPlan: { lessons: [] },
    violations: [],
  })
  await approvePlan(teacher, course.id)

  // 步骤 4/6 真实产物依赖素材证据单元：种子一个 ready 素材 + 一条 source unit + 一帧。
  const assetId = newId('mediaAsset')
  await query(
    `INSERT INTO media_assets (id, course_id, original_name, source_path, status, duration_s)
     VALUES ($1, $2, 'seed.mp4', 'sources/x/source', 'ready', 120)`,
    [assetId, course.id],
  )
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, visual_desc)
     VALUES ($1, $2, $3, 20000, 50000, '讲师在周线图上逐笔画出趋势线，讲解高低点抬升的判断依据。', '讲师手绘趋势线')`,
    [mockUnitIdFor(course.id), course.id, assetId],
  )
  await query(
    `INSERT INTO media_frames (id, asset_id, at_ms, path)
     VALUES ($1, $2, 30000, 'frames/seed/30000.jpg')`,
    [newId('mediaFrame'), assetId],
  )

  // 第一段：慢速 mock 拉开窗口，跑到中途 SIGKILL
  mock.delayMs = 250
  child = await spawnWorker()
  await waitFor('已有产物落库且节在跑', async () => {
    const rows = await query<{ id: string }>(
      `SELECT id FROM section_case_stocks WHERE course_id = $1`, [course.id],
    )
    const sections = await listSections(course.id)
    return rows.length > 0 && sections.some((s) => s.run_status === 'running')
  })
  // 崩溃前已完成的节：重启后必须原样不动（快照比对 run_attempts / updated_at）。
  const snapshot = await query<{ id: string; run_attempts: number; updated_at: Date }>(
    `SELECT id, run_attempts, updated_at FROM sections
     WHERE course_id = $1 AND run_status = 'complete'`, [course.id],
  )
  const stockIds = await query<{ id: string }>(
    `SELECT id FROM section_case_stocks WHERE course_id = $1 ORDER BY id`, [course.id],
  )
  const killed = child
  killed.kill('SIGKILL')
  await new Promise<void>((resolve) => {
    killed.on('exit', () => resolve())
    setTimeout(resolve, 2000)
  })
  assert.notEqual(killed.exitCode, 0, '进程确实被杀')

  // 第二段：心跳冷却过后重启（回收阈值 2s），恢复正常速度
  await new Promise((resolve) => setTimeout(resolve, 2600))
  mock.delayMs = 0
  child = await spawnWorker()
  await waitFor('全部节完成', async () => {
    const sections = await listSections(course.id)
    return sections.length > 0 && sections.every((s) => s.status === 'complete' && s.run_status === 'complete')
  })

  // 崩溃前完成的节没有被重跑：run_attempts 与 updated_at 保持原值。
  const afterSections = await query<{ id: string; run_attempts: number; updated_at: Date }>(
    `SELECT id, run_attempts, updated_at FROM sections WHERE course_id = $1`, [course.id],
  )
  for (const shot of snapshot) {
    const row = afterSections.find((r) => r.id === shot.id)
    assert.ok(row, '崩溃前完成的节仍在')
    assert.equal(row?.run_attempts, shot.run_attempts, `崩溃前完成的节 ${shot.id} 没有被重跑`)
    assert.equal(row?.updated_at.toISOString(), shot.updated_at.toISOString(), `崩溃前完成的节 ${shot.id} 时间戳未变`)
  }
  // 案例股清单幂等：UNIQUE 约束下不因续跑重写出重复行、原行 id 不变。
  const afterStockIds = await query<{ id: string }>(
    `SELECT id FROM section_case_stocks WHERE course_id = $1 ORDER BY id`, [course.id],
  )
  assert.deepEqual(afterStockIds.map((r) => r.id), stockIds.map((r) => r.id), '清单行原样（id 不变、无重复）')

  child.kill('SIGKILL')
})
