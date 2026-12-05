/**
 * 制作台目检种子：给预览演示课补上「节级 Agent 生产」的中途态，
 * 让制作台（课时树 + 当前节工作区 + Agent 对话流）有真实数据可看。
 *
 * 只写本机运行期数据（本地库），不入库、不触线上环境。
 * 幂等：重复跑不产生重复行。
 *
 * 用法：node --env-file-if-exists=.env --conditions=react-server --import tsx \
 *   scripts/ops/seed-production-studio.ts
 */
import pg from 'pg'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('[seed-studio] 需要 DATABASE_URL')
  process.exit(1)
}

const COURSE_ID = 'crs_b2b2b2b2b2b2b2b2'
const DONE_SECTION = '1-1'
const RUNNING_SECTION = '1-2'
const QUEUED_SECTION = '1-3'
const JOB_ID = 'job_b3b3b3b3b3b3b3b3'

const client = new pg.Client({ connectionString: databaseUrl })
await client.connect()
try {
  // 第二节与第三节（课时树要有多节才看得出层次）。
  for (const [sectionId, title, order] of [
    [RUNNING_SECTION, '趋势方向、能量与惯性', 2],
    [QUEUED_SECTION, '周期机会与趋势主线', 3],
  ] as const) {
    await client.query(
      `INSERT INTO sections (id, course_id, section_id, title, sort_order)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (course_id, section_id) DO NOTHING`,
      [`sec_${sectionId.replace(/-/g, '')}`, COURSE_ID, sectionId, title, order],
    )
  }

  // 节级运行态：完成 / 制作中 / 排队（run_* 列承载，对外 status 只认 complete）。
  await client.query(
    `UPDATE sections
     SET status = 'complete', run_status = 'complete', run_attempts = 1, run_heartbeat_at = now(), updated_at = now()
     WHERE course_id = $1 AND section_id = $2`,
    [COURSE_ID, DONE_SECTION],
  )
  await client.query(
    `UPDATE sections
     SET run_status = 'running', run_attempts = 2, run_heartbeat_at = now(), updated_at = now()
     WHERE course_id = $1 AND section_id = $2`,
    [COURSE_ID, RUNNING_SECTION],
  )
  await client.query(
    `UPDATE sections SET run_status = 'pending', run_attempts = 0, updated_at = now()
     WHERE course_id = $1 AND section_id = $2`,
    [COURSE_ID, QUEUED_SECTION],
  )

  // 正在跑的那节要有正文与出处——制作台要同步显示「做出来的内容 + 引用的素材」。
  await client.query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, visual_desc, extra)
     VALUES ($1, $2, $3, 90000, 150000, $4, $5, $6::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [
      'su_a5a5a5a5a5a5a5a5',
      COURSE_ID,
      'ast_d4d4d4d4d4d4d4d4',
      '老师讲惯性：方向一旦确立就不会立刻改变，反转需要结构破坏。',
      '老师在白板上画两条方向相反的折线对比。',
      JSON.stringify({
        frameIds: [],
        chartType: 'line',
        teachingPoints: ['方向确立后有惯性', '反转需要结构破坏'],
      }),
    ],
  )
  const runningBody = [
    '# 2. 趋势方向、能量与惯性',
    '',
    '## 2.1 方向与能量',
    '',
    '**方向**是价格运行的朝向，**能量**是推动这个朝向的强度。老师在原片里把两者分开讲：没有方向的趋势不成立，没有能量的趋势走不远。',
    '',
    ':::sidenote title="方向 vs 能量"',
    '方向回答「往哪走」，能量回答「能走多远」。',
    ':::',
    '',
    '## 2.2 惯性',
    '',
    '惯性指方向一旦确立就难以立刻改变：[[unit:su_a5a5a5a5a5a5a5a5|原片讲解：惯性与反转]]。老师强调判断反转不能靠感觉，要等**结构破坏**出现。',
    '',
    ':::board unitId="su_a5a5a5a5a5a5a5a5"',
    '惯性期里价格可以反复试探关键点，但只要结构没破，方向就还在。',
    ':::',
    '',
    ':::warn title="常见误用：把加速当反转" variant="misuse"',
    '斜率变陡只是能量变化，不等于方向反转。',
    ':::',
  ].join('\n')
  await client.query(
    `UPDATE sections SET body = $3, body_status = 'draft', dsl_version = 2
     WHERE course_id = $1 AND section_id = $2`,
    [COURSE_ID, RUNNING_SECTION, runningBody],
  )

  // 案例股（看板节行「案例股 2」有东西可数；K 线页签有行情位）。
  for (const [code, name, exchange, period, from, to] of [
    ['600519', '贵州茅台', 'SH', '1w', '2023-01-01', '2023-12-31'],
    ['000001', '平安银行', 'SZ', '1d', '2024-03-04', '2024-03-15'],
  ] as const) {
    await client.query(
      `INSERT INTO section_case_stocks
         (id, course_id, section_id, code, name, exchange, period, window_start, window_end, events, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, '[]'::jsonb, '[]'::jsonb)
       ON CONFLICT (course_id, section_id, code, period) DO NOTHING`,
      [`cst_${code}`, COURSE_ID, RUNNING_SECTION, code, name, exchange, period, from, to],
    )
  }

  // 进行中那节的课件卡：从第一节复制三个课件（断言证明一并带走；源行不存在时静默跳过）。
  const WIDGET_IDS: { from: string; to: string }[] = [
    { from: 'wid_a100000000000001', to: 'wid_b200000000000001' },
    { from: 'wid_a100000000000004', to: 'wid_b200000000000004' },
    { from: 'wid_a100000000000006', to: 'wid_b200000000000006' },
  ]
  for (const { from, to } of WIDGET_IDS) {
    await client.query(
      `INSERT INTO widget_specs (id, course_id, section_id, type, code, spec_version, version, spec)
       SELECT $2, course_id, $3, type, code, spec_version, version, spec
       FROM widget_specs WHERE id = $1
       ON CONFLICT (id) DO NOTHING`,
      [from, to, RUNNING_SECTION],
    )
    await client.query(
      `INSERT INTO widget_validations (widget_id, assertion, status, params, detail)
       SELECT $2, assertion, status, params, detail FROM widget_validations WHERE widget_id = $1
       ON CONFLICT (widget_id, assertion) DO NOTHING`,
      [from, to],
    )
  }

  // 在跑的生产任务（看板与停止按钮认它）。这课的生产任务由本脚本独占：
  // 先清掉旧行再插一条 id 合法的，免得留下不合契约的行（看板会因 job.id 校验失败）。
  await client.query(
    `DELETE FROM pipeline_jobs WHERE course_id = $1 AND kind = 'production_run'`,
    [COURSE_ID],
  )
  await client.query(
    `INSERT INTO pipeline_jobs (id, course_id, kind, status, step, progress, attempts)
     VALUES ($1, $2, 'production_run', 'running', 'running', 40, 1)`,
    [JOB_ID, COURSE_ID],
  )

  // 事件流（production_started + 在跑节的模型调用聚合行）——progress 事件都写
  // production 线程的 agent_messages，production_events 表已停写。
  {
    const owner = await client.query<{ owner_id: string }>(
      `SELECT owner_id FROM courses WHERE id = $1`,
      [COURSE_ID],
    )
    const ownerId = owner.rows[0]?.owner_id
    if (!ownerId) throw new Error('课程不存在')
    await client.query(
      `INSERT INTO agent_threads (id, course_id, phase, status, created_by)
       VALUES ('thr_seed_studio_0001', $1, 'production', 'open', $2)
       ON CONFLICT (course_id) WHERE status = 'open' DO NOTHING`,
      [COURSE_ID, ownerId],
    )
    const thread = await client.query<{ id: string }>(
      `SELECT id FROM agent_threads WHERE course_id = $1 AND status = 'open'`,
      [COURSE_ID],
    )
    const threadId = thread.rows[0]!.id
    await client.query(`DELETE FROM agent_messages WHERE thread_id = $1`, [threadId])
    await client.query(
      `INSERT INTO agent_messages (id, thread_id, role, payload)
       VALUES
         ($1, $2, 'event', $3::jsonb),
         ($4, $2, 'event', $5::jsonb)`,
      [
        'am_seed_studio_started',
        threadId,
        JSON.stringify({ kind: 'production_started', detail: '本轮制作开始：3 节待产，每节一次 Agent 自主完成全部产物。', level: 'info' }),
        'am_seed_studio_model',
        threadId,
        JSON.stringify({
          kind: 'model_call',
          detail: '趋势方向、能量与惯性 · 6 次模型调用（M3.1-Flash） · 总耗时 96.4s · tokens 共 61200 / 8420',
          level: 'info',
          runIds: ['run_seed_studio'],
          sectionId: RUNNING_SECTION,
          sectionTitle: '趋势方向、能量与惯性',
        }),
      ],
    )
  }

  console.log('[seed-studio] 就绪：课程', COURSE_ID, '· 三节运行态 + 事件流')
} finally {
  await client.end()
}
