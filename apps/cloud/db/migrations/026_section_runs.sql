-- ============================================================
-- 026 节级运行行（去九步化）
--
-- 生产引擎从「逐节九步状态机」改为「一节一轮 Agent 自主生产」：
--   production_tasks（逐步行，9 行/节）停写保留（溯源历史），不再驱动生产；
--   运行状态收敛到 sections.run_* 列（复用既有 UNIQUE(course_id, section_id)，
--   不另建表——与 sections 一一对应，新表是纯增熵）。
--
-- 不变量：
--   sections.status pending → complete 语义不动（对外只认 complete，绝不部分落库）；
--   run_status 承载运行态（pending / running / suspended / complete），
--   挂起（工具级复检三次拒绝等）不混入对外 status。
--   ai_task_bindings 播种 content.section_agent（继承 content.section_draft 绑定），
--   旧五个 content.* 槽位保留不删（运营台兼容）。
--
-- 台账按**文件名**记账：已应用过的迁移文件不可改内容、不可复用文件名。
-- ============================================================

-- ---------------------------------------------------------------- 节级运行列
ALTER TABLE sections
  ADD COLUMN IF NOT EXISTS run_status text DEFAULT 'pending'
    CONSTRAINT sections_run_status_check
      CHECK (run_status IN ('pending', 'running', 'suspended', 'complete')),
  ADD COLUMN IF NOT EXISTS run_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS run_last_error text,
  ADD COLUMN IF NOT EXISTS run_heartbeat_at timestamptz;

CREATE INDEX IF NOT EXISTS sections_course_run_status_idx
  ON sections (course_id, run_status);

-- ---------------------------------------------------------------- 回填
-- 有旧任务行的节：任一 pending_manual → suspended；有未完成步 → pending；
-- 全部 done → complete。attempts 取各步最大值（节级重试次数的近似），挂起原因取挂起步的 last_error。
UPDATE sections s SET
  run_status = v.status,
  run_attempts = v.attempts,
  run_last_error = v.err
FROM (
  SELECT course_id, section_id,
    CASE
      WHEN BOOL_OR(status = 'pending_manual') THEN 'suspended'
      WHEN BOOL_OR(status <> 'done') THEN 'pending'
      ELSE 'complete'
    END AS status,
    MAX(attempts) AS attempts,
    MAX(last_error) FILTER (WHERE status = 'pending_manual') AS err
  FROM production_tasks
  GROUP BY course_id, section_id
) v
WHERE s.course_id = v.course_id
  AND s.section_id = v.section_id
  AND s.run_status IS NULL;

-- 无任务行（演示直插节）或从未播种的：按对外 status 兜底。
UPDATE sections SET run_status = 'complete' WHERE status = 'complete' AND run_status IS NULL;
UPDATE sections SET run_status = 'pending' WHERE run_status IS NULL;

-- ---------------------------------------------------------------- 槽位播种
-- content.section_agent 继承 content.section_draft 的主备绑定（同是教材产出口，
-- 最接近的旧槽位）；运营可在运营台改绑。旧槽位不删。
INSERT INTO ai_task_bindings (task, primary_model_id, backup_model_id)
SELECT 'content.section_agent', b.primary_model_id, b.backup_model_id
FROM ai_task_bindings b
WHERE b.task = 'content.section_draft'
ON CONFLICT (task) DO NOTHING;
