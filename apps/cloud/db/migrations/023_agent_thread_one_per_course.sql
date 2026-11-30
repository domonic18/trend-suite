-- 一课一线程：方案期与制作期共用同一条对话。
--
-- 此前每课每 phase 至多一个 open 线程（唯一索引 (course_id, phase) WHERE status='open'），
-- 方案批准后另起一条 production 线程——方案阶段的对话留在旧线程里，
-- 教师在制作台读到的是一段空对话（arch/08 §2）。
--
-- 现在：一门课至多一条 open 线程，phase 变成「当前阶段」这个可变属性。

-- 1) 存量合并：同一课有多条 open 线程时，保留方案线程（phase='plan'，装着方案期对话），
--    其余线程的消息搬过去、线程置 closed。
--    agent_messages.seq 是全局 bigserial NOT NULL UNIQUE，两条线程的消息在全局 seq 上
--    天然连续有序，搬迁后无需重排序号（重排反而会撞唯一键）。
DO $$
DECLARE
  extra record;
  keeper_id text;
BEGIN
  FOR extra IN
    SELECT t.id AS id, t.course_id AS course_id
      FROM agent_threads t
     WHERE t.status = 'open'
       AND EXISTS (
         SELECT 1 FROM agent_threads k
          WHERE k.course_id = t.course_id AND k.status = 'open' AND k.id <> t.id
       )
  LOOP
    SELECT k.id INTO keeper_id
      FROM agent_threads k
     WHERE k.course_id = extra.course_id AND k.status = 'open'
     ORDER BY (k.phase = 'plan') DESC, k.created_at ASC, k.id ASC
     LIMIT 1;
    IF keeper_id IS NULL OR keeper_id = extra.id THEN CONTINUE; END IF;

    UPDATE agent_messages SET thread_id = keeper_id WHERE thread_id = extra.id;
    UPDATE agent_threads SET status = 'closed' WHERE id = extra.id;

    -- 被并掉线程的 checkpoint 链一并清掉：生产 Agent 从保留线程的链续跑。
    -- checkpoint 表由 langgraph 的 saver 建（不在迁移里），不存在就跳过。
    IF to_regclass('checkpoints') IS NOT NULL THEN
      DELETE FROM checkpoints WHERE thread_id = 'chat/' || extra.id;
    END IF;
    IF to_regclass('checkpoint_blobs') IS NOT NULL THEN
      DELETE FROM checkpoint_blobs WHERE thread_id = 'chat/' || extra.id;
    END IF;
    IF to_regclass('checkpoint_writes') IS NOT NULL THEN
      DELETE FROM checkpoint_writes WHERE thread_id = 'chat/' || extra.id;
    END IF;

    -- 指向被并掉线程的在途任务改指保留线程（唯一键冲突的先不动——
    -- 那条任务本来就该由引擎按「待处理输入」重新入队）。
    UPDATE pipeline_jobs j SET thread_id = keeper_id
     WHERE j.thread_id = extra.id
       AND NOT EXISTS (
         SELECT 1 FROM pipeline_jobs k
          WHERE k.kind = j.kind
            AND k.thread_id = keeper_id
            AND k.status IN ('queued', 'running')
            AND COALESCE(k.asset_id, k.course_id) = COALESCE(j.asset_id, j.course_id)
       );
  END LOOP;
END $$;

-- 2) 唯一索引改口径：一课一条 open 线程（phase 不再参与唯一性）。
DROP INDEX IF EXISTS agent_threads_one_open_idx;
CREATE UNIQUE INDEX IF NOT EXISTS agent_threads_one_open_idx
  ON agent_threads (course_id) WHERE status = 'open';

-- 3) 存量课程的阶段归位：方案已批准的课，线程的阶段属性翻成 production
--    （此后批准不再另起线程——合并进来的那条就是它）。
UPDATE agent_threads t
   SET phase = 'production'
 WHERE t.status = 'open'
   AND t.phase = 'plan'
   AND EXISTS (
     SELECT 1 FROM course_plans p
      WHERE p.course_id = t.course_id AND p.status = 'approved'
   );
