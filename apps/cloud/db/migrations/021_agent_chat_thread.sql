-- agent_chat 任务的线程归属单列化：线程 id 原先塞在 step 列（一列两义：
-- step 是「跑到哪一步」，线程 id 是「处理哪条会话」）。
ALTER TABLE pipeline_jobs ADD COLUMN IF NOT EXISTS thread_id text;

-- 存量搬迁：step 列里形如 thr_<16 hex> 的值才是线程 id（其余是 queued/done 等步名）。
-- 搬完后 step 回到课程级任务的初始步名 'pending'（与 jobs/kinds.ts 的
-- JOB_STEP_PENDING 同值——迁移里写死的那一份，代码里是唯一真相源）。
UPDATE pipeline_jobs
   SET thread_id = step, step = 'pending'
 WHERE kind = 'agent_chat' AND step ~ '^thr_[0-9a-f]{16}$';

-- 活跃任务唯一键带上线程：同一课的 agent_chat 计划/制作两条线各自一个任务，
-- 互不吞对方的唤醒；其余 kind 的 thread_id 为空，唯一键行为不变。
DROP INDEX IF EXISTS pipeline_jobs_active_idx;
CREATE UNIQUE INDEX IF NOT EXISTS pipeline_jobs_active_idx
  ON pipeline_jobs (COALESCE(asset_id, course_id), kind, COALESCE(thread_id, ''))
  WHERE status IN ('queued', 'running');

CREATE INDEX IF NOT EXISTS pipeline_jobs_thread_idx
  ON pipeline_jobs (thread_id) WHERE thread_id IS NOT NULL;
