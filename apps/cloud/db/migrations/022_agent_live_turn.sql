-- ============================================================
-- 022 Agent 对话流式化：进行中状态表（arch/08 §3 流式口径）
--
--   agent_live_turns  本轮「进行中」的助手状态（每线程一行累积态）
--
-- Agent 跑在队列 worker 里，SSE 端点在 web 进程——两者不共享内存，
-- 进行中的正文/思考/工具调用经这一行跨进程传递：worker 边跑边 upsert，
-- web 每 300ms 读一次快照。轮次结束后 worker 删掉这一行，
-- 最终 assistant 消息落库即取代它。
--
-- 累积态而非增量日志：正文是累积值，前端整段替换即可，不必再引一个游标。
-- ============================================================

CREATE TABLE IF NOT EXISTS agent_live_turns (
  thread_id  text PRIMARY KEY REFERENCES agent_threads (id) ON DELETE CASCADE,
  text       text NOT NULL DEFAULT '',
  thinking   text NOT NULL DEFAULT '',
  tools      jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 过期判定（worker 崩溃会留下脏行）：按 updated_at 扫。
CREATE INDEX IF NOT EXISTS agent_live_turns_updated_idx
  ON agent_live_turns (updated_at);
