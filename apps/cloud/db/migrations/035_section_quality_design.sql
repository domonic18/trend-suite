-- ============================================================
-- 035 课件质量专项：sections 加教学设计与质量复核两列（教师端需求 T12 / arch/05 §7.1）
--
--   design   节级 Agent 动笔前写的教学设计（目标 / 带走的判断 / 讲授顺序 / 图示计划 / 互动计划），
--            只读留档：教师可见、质量复核员按它判「产物是否服务于设计」；重产覆盖。
--   quality  质量复核记录 { result | null, error | null }：result = 五维分数 + 问题清单 +
--            passed / flagged / reviseRounds；复核员出错时 result 为 null、error 带原因。
--
-- 两列都是 jsonb、可空、无索引：按节读取，不按内容查询。
-- 回滚：ALTER TABLE sections DROP COLUMN IF EXISTS quality, DROP COLUMN IF EXISTS design;
-- ============================================================

ALTER TABLE sections
  ADD COLUMN IF NOT EXISTS design jsonb,
  ADD COLUMN IF NOT EXISTS quality jsonb;
