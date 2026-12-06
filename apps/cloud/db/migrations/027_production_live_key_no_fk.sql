-- ============================================================
-- 027 生产期 live 行键摘外键（arch/08 §6 双行合并）
--
--   agent_live_turns.thread_id 的外键（→ agent_threads.id）挡住生产行：
--   生产期 live 写独立行键 `${threadId}#production`，该值不在 agent_threads
--   里，每次 upsert 都违反外键（写失败被 live 的「失败静默」吞掉——live 只是
--   呈现，不参与业务判定，所以现象是行永远缺席而非报错）。
--
--   live 行本就是临时态（轮次收口删除、TTL 过期兜底），不依赖引用完整性，
--   摘掉外键即可；线程删除残留的孤儿行由 readLiveTurn 的 TTL 判定兜底。
-- ============================================================

ALTER TABLE agent_live_turns
  DROP CONSTRAINT IF EXISTS agent_live_turns_thread_id_fkey;
