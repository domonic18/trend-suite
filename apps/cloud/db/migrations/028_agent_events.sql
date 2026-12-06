-- ============================================================
-- 028 Agent transcript 单源（arch/08 v9 §2）
--
--   agent_events  追加式事件日志——消息流唯一真相源：
--                 user_message / assistant_message / run_started /
--                 run_ended / plan / plan_item / thinking / tool_call /
--                 ask / answer / note（词表 = contracts/agent-chat.ts）。
--
-- 替代 agent_messages 的对话写入路径：旧表停写保留（溯源不迁移）。
-- agent_live_turns 保留作在途分片的运输层（轮次结束删行，durables 全在本表）。
-- 事件只追加不更新；answer 恰好一次由部分唯一索引兜底。
-- ============================================================

CREATE TABLE IF NOT EXISTS agent_events (
  id         text PRIMARY KEY,
  thread_id  text NOT NULL REFERENCES agent_threads (id) ON DELETE CASCADE,
  -- 全局单调游标：SSE Last-Event-ID / 增量轮询同一口径。
  seq        bigserial NOT NULL UNIQUE,
  -- 轮次分组：chat 每轮一个；production 每节一轮一个；系统留痕可空。
  run_id     text,
  kind       text NOT NULL,
  payload    jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- 产生该事件的模型调用账目（无模型调用为空）。
  ai_run_id  text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_events_thread_seq ON agent_events (thread_id, seq);

-- 同一 ask 的回答恰好一次（答案处理器并发兜底）。
CREATE UNIQUE INDEX IF NOT EXISTS agent_events_answer_once
  ON agent_events (thread_id, (payload->>'askId')) WHERE kind = 'answer';
