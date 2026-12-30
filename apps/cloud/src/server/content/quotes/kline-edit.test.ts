import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import * as productionRepo from '@/server/production/repo'
import * as quotesRepo from '@/server/content/quotes/repo'
import * as widgetsRepo from '@/server/content/widgets/repo'
import { HttpError } from '@/server/lib/http'
import { revertRevision } from '@/server/content/textbook/edit-service'
import * as textbookRepo from '@/server/content/textbook/repo'
import { rewriteStockCode, editCaseStock } from './edit-service'

/**
 * 案例股属性编辑（教师端需求 T17；arch/06 §5）：周期 / 起始时间走复检 + 重读；
 * 改代码同步改写锚 / 回放块 / 课件并重证断言——新代码行情未就绪 → 422 且清单回滚；
 * K 线修订可回退（清单 / 课件 / 正文三元还原）。
 */

const UNIT_ID = 'su_0123456789abcdef'
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

const REPLAY_SPEC = {
  type: 'bar-replay-decision',
  specVersion: 1,
  citations: [UNIT_ID],
  code: '600519',
  window: { from: '2024-03-01', to: '2024-03-31' },
  annotations: [{ unitId: UNIT_ID, atMs: 30000, kind: 'structure', d: '2024-03-05', label: '放量突破' }],
  decisions: [
    {
      atDate: '2024-03-04',
      question: '趋势是延续还是反转？',
      options: [{ label: '延续' }, { label: '反转' }],
      correct: '延续',
      revealText: '后市重心继续上移，趋势被验证。',
      unitId: UNIT_ID,
      atMs: 30000,
    },
  ],
  assertions: { answerUnique: true, decisionPointsGrounded: true, revealMonotonic: true, annotationTermsGrounded: true },
}

const BARS = [
  { d: '2024-03-04', o: 1, h: 2, l: 0.5, c: 1.5, v: 10 },
  { d: '2024-03-05', o: 1.5, h: 2.5, l: 1, c: 2, v: 20 },
]

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'

async function seedCourse(name: string) {
  const teacher = await createAccount({
    username: `kl-${randomBytes(4).toString('hex')}`,
    password: 'correct-horse',
    role: 'producer',
    displayName: 'K线老师',
  })
  const course = await createCourse(teacher.id, name)
  const assetId = `med_${createHash('sha256').update(course.id).digest('hex').slice(0, 16)}`
  await query(
    `INSERT INTO media_assets (id, course_id, original_name, source_path, status, duration_s)
     VALUES ($1, $2, 'seed.mp4', 'sources/nowhere/source', 'ready', 60)`,
    [assetId, course.id],
  )
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, visual_desc, extra, chunk_index)
     VALUES ($1, $2, $3, 20000, 50000, '讲师手绘趋势线。', '讲师手绘趋势线', '{}', 0)`,
    [UNIT_ID, course.id, assetId],
  )
  return {
    actor: { id: teacher.id, username: teacher.username, role: teacher.role, displayName: teacher.displayName, courseAccess: teacher.courseAccess },
    courseId: course.id,
  }
}

async function seedSection(courseId: string, sectionId: string, order: number, body: string) {
  await productionRepo.seedProduction(courseId, [{ sectionId, title: `节 ${sectionId}`, order }])
  await textbookRepo.saveSectionBody({ courseId, sectionId, dslVersion: 2, body })
}

async function seedStock(courseId: string, sectionId: string, code: string, period: '1d' | '1w', events: { date: string; label: string }[] = []) {
  // 复检要求 2–4 只：伴股代码按字典序排在目标之后，目标始终是 stocks[0]
  await quotesRepo.replaceCaseStocks(courseId, sectionId, [
    { code, name: `股${code}`, exchange: 'SH', period, windowStart: '2024-03-01', windowEnd: '2024-03-31', events, notes: [] },
    { code: '601318', name: '伴股', exchange: 'SH', period, windowStart: '2024-03-01', windowEnd: '2024-03-31', events: [], notes: [] },
  ])
  await quotesRepo.upsertBars(code, period, BARS)
  await quotesRepo.upsertBars('601318', period, BARS)
}

async function expectStatus(fn: () => Promise<unknown>, status: number, pattern?: RegExp): Promise<HttpError> {
  try {
    await fn()
  } catch (err) {
    assert.ok(err instanceof HttpError, `应为 HttpError，得到 ${(err as Error).message}`)
    assert.equal(err.status, status, (err as Error).message)
    if (pattern) assert.match(err.message, pattern)
    return err
  }
  throw new Error('应当抛错但没有')
}

test('rewriteStockCode：锚与 replay / annotation 开行的 code= 改写（含引号写法），其他行不动', () => {
  const body = [
    '看 [[stock:600519|茅台]]。',
    ':::replay code=600519 caption="回放"',
    ':::',
    ':::annotation code="600519" unitId=su_1 assetId=med_1',
    '{"d":"2024-03-05"}',
    ':::',
    '正文里提到 code=600519 不改',
    '[[stock:6005191|另一只]]',
  ].join('\n')
  const next = rewriteStockCode(body, '600519', '600036')
  const lines = next.split('\n')
  assert.equal(lines[0], '看 [[stock:600036|茅台]]。')
  assert.equal(lines[1], ':::replay code=600036 caption="回放"')
  assert.equal(lines[3], ':::annotation code="600036" unitId=su_1 assetId=med_1')
  assert.equal(lines[6], '正文里提到 code=600519 不改')
  assert.equal(lines[7], '[[stock:6005191|另一只]]')
})

test('editCaseStock：改周期 → 复检落库、行情按新周期重读、修订 kind=kline', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('周期课')
  await seedSection(courseId, '1-1', 1, '看 [[stock:600519|茅台]]。')
  await seedStock(courseId, '1-1', '600519', '1d')
  const stocks = await quotesRepo.listCaseStocks(courseId, '1-1')
  await quotesRepo.upsertBars('600519', '1w', [{ d: '2024-03-04', o: 1, h: 2, l: 1, c: 1.5, v: 100 }])

  const result = await editCaseStock(actor, courseId, '1-1', {
    baseHash: sha256('看 [[stock:600519|茅台]]。'),
    stockId: stocks[0]!.id,
    patch: { period: '1w' },
    fetch: false,
  })
  const after = await quotesRepo.listCaseStocks(courseId, '1-1')
  assert.equal(after[0]!.period, '1w')
  assert.equal(result.quotes.stocks[0]?.period, '1w')
  assert.equal(result.quotes.stocks[0]?.bars.length, 1)
  assert.equal(result.revision.kind, 'kline')
  assert.equal(result.revision.structural, false)
  assert.equal(result.content.caseStocks[0]?.period, '1w')
  // 周期从 1d 自动升到 1w 不会再发生（已是 1w）；窗口提前到日线深度以下会自动升周期并提示
  await quotesRepo.upsertBars('600519', '1w', BARS)
  const earlier = await editCaseStock(actor, courseId, '1-1', {
    baseHash: result.content.bodyHash!,
    stockId: after[0]!.id,
    patch: { period: '1d', windowStart: '2024-01-02' },
    fetch: false,
  })
  assert.match(earlier.warnings.join('|'), /日线深度不足/)
  const final = await quotesRepo.listCaseStocks(courseId, '1-1')
  assert.equal(final[0]!.period, '1w')
  assert.equal(final[0]!.window_start, '2024-01-02')
})

test('editCaseStock：起始时间收窄 → 落窗外事件剔除并提示；非 A 股代码段 422 且清单未动', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('窗口课')
  await seedSection(courseId, '1-1', 1, '正文。')
  await seedStock(courseId, '1-1', '600519', '1d', [
    { date: '2024-03-05', label: '突破' },
    { date: '2024-03-28', label: '财报' },
  ])
  const stocks = await quotesRepo.listCaseStocks(courseId, '1-1')

  const result = await editCaseStock(actor, courseId, '1-1', {
    baseHash: sha256('正文。'),
    stockId: stocks[0]!.id,
    patch: { windowStart: '2024-03-10' },
    fetch: false,
  })
  assert.equal(result.content.caseStocks[0]?.windowStart, '2024-03-10')
  assert.deepEqual(result.content.caseStocks[0]?.events, [{ date: '2024-03-28', label: '财报' }])
  assert.match(result.warnings.join('|'), /「突破」 不在新窗口内，已剔除/)

  await expectStatus(
    () =>
      editCaseStock(actor, courseId, '1-1', {
        baseHash: result.content.bodyHash!,
        stockId: result.content.caseStocks[0]!.id,
        patch: { code: '123456' },
        fetch: false,
      }),
    422,
    /不是支持的 A 股代码段/,
  )
  const unchanged = await quotesRepo.listCaseStocks(courseId, '1-1')
  assert.equal(unchanged[0]!.code, '600519')
})

test('editCaseStock：改代码 → 锚 / 回放块 / 课件引用同步改写并重证；行情未就绪 422 回滚；回退三元还原', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('改码课')
  const body = [
    '# 回放',
    '',
    '看 [[stock:600519|茅台]]。',
    '',
    ':::replay code=600519 caption="回放"',
    ':::',
  ].join('\n')
  await seedSection(courseId, '1-1', 1, body)
  await seedStock(courseId, '1-1', '600519', '1d')
  await widgetsRepo.upsertWidgetByCode({
    courseId,
    sectionId: '1-1',
    type: 'bar-replay-decision',
    code: '600519',
    specVersion: 1,
    spec: REPLAY_SPEC,
    proofs: Object.keys(REPLAY_SPEC.assertions).map((assertion) => ({ assertion, params: {}, detail: 'seed' })),
  })
  const stocks = await quotesRepo.listCaseStocks(courseId, '1-1')

  // 新代码没有缓存行情、又不拉源 → 证明不过 → 422，清单回滚
  await expectStatus(
    () =>
      editCaseStock(actor, courseId, '1-1', {
        baseHash: sha256(body),
        stockId: stocks[0]!.id,
        patch: { code: '600036' },
        fetch: false,
      }),
    422,
    /新代码行情未就绪.*没有真实行情/,
  )
  assert.equal((await quotesRepo.listCaseStocks(courseId, '1-1'))[0]!.code, '600519')
  assert.equal((await repo_body(courseId, '1-1')), body)

  // 新代码行情就位 → 锚 / 块 / 课件同步改写，证明行齐全
  await quotesRepo.upsertBars('600036', '1d', BARS)
  const result = await editCaseStock(actor, courseId, '1-1', {
    baseHash: sha256(body),
    stockId: stocks[0]!.id,
    patch: { code: '600036' },
    fetch: false,
  })
  assert.equal(result.content.body, body.replaceAll('600519', '600036'))
  assert.equal(result.content.caseStocks[0]?.code, '600036')
  assert.equal(result.quotes.stocks[0]?.code, '600036')
  assert.equal(result.revision.kind, 'kline')
  assert.equal(result.revision.structural, true)
  const widgets = await widgetsRepo.listWidgets(courseId, '1-1')
  assert.equal(widgets.length, 1)
  assert.equal(widgets[0]!.code, '600036')
  const validations = await widgetsRepo.listValidations([widgets[0]!.id])
  assert.equal(validations.length, 4)
  assert.ok(validations.every((row) => row.status === 'pass'))
  assert.equal(result.content.widgets[0]?.code, '600036')

  // 回退：清单 / 课件 / 正文三元还原，正文仍过完整性检查
  const reverted = await revertRevision(actor, courseId, '1-1', result.revision.id, {})
  assert.equal(reverted.content.body, body)
  assert.equal(reverted.content.caseStocks[0]?.code, '600519')
  assert.equal(reverted.content.widgets[0]?.code, '600519')
  const restored = await widgetsRepo.listWidgets(courseId, '1-1')
  assert.equal(restored[0]!.code, '600519')
  assert.equal((await widgetsRepo.listValidations([restored[0]!.id])).length, 4)
})

async function repo_body(courseId: string, sectionId: string): Promise<string | null> {
  return (await textbookRepo.findSectionContent(courseId, sectionId))?.body ?? null
}
