-- ============================================================
-- 030 Agent 工具调用诊断追踪与事件查询索引（运营台需求 §7）
--
--   agent_tool_traces  记录工具调用的脱敏入参与执行回执（单条预算 48KB，
--                      留存 30 天按采样顺手清理），与 ai_runs 账本分表，
--                      供 /ops/runs/[runId] 合并 agent_events 与 ai_runs
--                      做全链路排障。
-- ============================================================

CREATE TABLE IF NOT EXISTS agent_tool_traces (
  id          text PRIMARY KEY,
  thread_id   text NOT NULL REFERENCES agent_threads (id) ON DELETE CASCADE,
  run_id      text NOT NULL,
  call_id     text NOT NULL,
  lane        text NOT NULL CHECK (lane IN ('chat', 'section')),
  tool_name   text NOT NULL,
  args        jsonb NOT NULL DEFAULT '{}'::jsonb,
  result      text,
  ok          boolean NOT NULL,
  latency_ms  integer,
  truncated   boolean NOT NULL DEFAULT false,
  ai_run_id   text REFERENCES ai_runs (id) ON DELETE SET NULL,
  course_id   text NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_tool_traces_run_created_idx
  ON agent_tool_traces (run_id, created_at);

CREATE INDEX IF NOT EXISTS agent_tool_traces_call_idx
  ON agent_tool_traces (call_id);

CREATE INDEX IF NOT EXISTS agent_tool_traces_ai_run_idx
  ON agent_tool_traces (ai_run_id)
  WHERE ai_run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS agent_tool_traces_course_created_idx
  ON agent_tool_traces (course_id, created_at DESC);

CREATE INDEX IF NOT EXISTS agent_tool_traces_created_idx
  ON agent_tool_traces (created_at);

-- 加速 /ops/runs 按 run_id 聚合/拉取以及 /ops/usage 按 ai_run_id 反查关联运行。
CREATE INDEX IF NOT EXISTS agent_events_run_seq_idx
  ON agent_events (run_id, seq)
  WHERE run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS agent_events_ai_run_idx
  ON agent_events (ai_run_id)
  WHERE ai_run_id IS NOT NULL;
