-- 大纲确认（教师端需求 T8「大纲优先交互」）：课程多一个阶段位——
-- 大纲生成页（单列编辑）与 Agent 对话工作区之间的门闩。
--
-- courses.plan_ack_at：教师在大纲生成页点「确认大纲，开始制作」的时间戳。
--   null = 大纲未确认，课程页渲染单列大纲生成页（生成中骨架 / 卡片编辑）；
--   非 null = 已确认，课程页渲染 Agent 对话工作区（批准确认卡在对话里）。
-- 幂等：重复确认只保留首次时间。

ALTER TABLE courses ADD COLUMN IF NOT EXISTS plan_ack_at timestamptz;
