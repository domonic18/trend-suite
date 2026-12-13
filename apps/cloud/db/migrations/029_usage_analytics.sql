-- ============================================================
-- 029 用量统计增强（运营台需求 §6 / arch/03 §2.4）
--
--   ai_runs  增列：
--     tokens_cached / tokens_reasoning —— 缓存与思考 Token 细分。
--       是 tokens_in / tokens_out 的**组成部分**（归一口径见 arch/07 §9.1），
--       只做拆解展示，不重复计入总量。
--     course_id / actor_id —— 采集端按 ref_type 在 startRun 时关联写入，
--       运行统计页按课程过滤/排行免 JOIN 直查；producer 的按本人课程
--       过滤（fail-closed）依赖 course_id。
--   索引    created_at DESC（区间扫描）/ (course_id, created_at)（课程过滤）
--           / (model, created_at)（模型过滤）。
--   回填    存量行按 ref_type 经关联表解析 course_id——只补 NULL 行，
--           重放安全；解析不出的行（无课程归属的全局调用）保持 NULL。
-- ============================================================

ALTER TABLE ai_runs
  ADD COLUMN IF NOT EXISTS tokens_cached integer,
  ADD COLUMN IF NOT EXISTS tokens_reasoning integer,
  ADD COLUMN IF NOT EXISTS course_id text REFERENCES courses (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS actor_id text REFERENCES users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS ai_runs_created_idx ON ai_runs (created_at DESC);
CREATE INDEX IF NOT EXISTS ai_runs_course_created_idx ON ai_runs (course_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_runs_model_created_idx ON ai_runs (model, created_at DESC);

-- ---------------------------------------------------------------- 历史回填
-- ref_type → 课程归属的解析路径（与采集端 resolveCourseId 同一口径）：
--   course → courses.id；agent_thread → agent_threads.course_id；
--   production_section → sections.course_id；media_asset → media_assets.course_id；
--   figure → figures.course_id。
UPDATE ai_runs r SET course_id = c.id FROM courses c
  WHERE r.course_id IS NULL AND r.ref_type = 'course' AND r.ref_id = c.id;

UPDATE ai_runs r SET course_id = t.course_id FROM agent_threads t
  WHERE r.course_id IS NULL AND r.ref_type = 'agent_thread' AND r.ref_id = t.id;

UPDATE ai_runs r SET course_id = s.course_id FROM sections s
  WHERE r.course_id IS NULL AND r.ref_type = 'production_section' AND r.ref_id = s.id;

UPDATE ai_runs r SET course_id = m.course_id FROM media_assets m
  WHERE r.course_id IS NULL AND r.ref_type = 'media_asset' AND r.ref_id = m.id;

UPDATE ai_runs r SET course_id = f.course_id FROM figures f
  WHERE r.course_id IS NULL AND r.ref_type = 'figure' AND r.ref_id = f.id;
