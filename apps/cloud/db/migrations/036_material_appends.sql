-- ============================================================
-- 036 追加素材决策（教师端需求 T9 / arch/05 §10）
--
--   material_appends  追加素材三选一的决策记录：素材快照（asset_id + asset_name）、
--                     处置（patch_section 只补这节 / rebuild_skeleton 重做课程骨架 /
--                     store_only 只入库暂不生产）、目标节、受影响节、状态
--                     （pending 进行中 → applied 已应用 / failed 失败可重试）与时间。
--                     素材删除不带走记录：asset_id 不做外键，asset_name 落快照。
--
-- 幂等护栏：唯一部分索引挡「同一决策重复触发」——同课程同素材同处置同目标节且未失败
-- 的决策只许一条（并发双击第二笔撞唯一冲突后回显既有决策，不重复重置）。
-- 回滚：DROP TABLE IF EXISTS material_appends;
-- ============================================================

CREATE TABLE IF NOT EXISTS material_appends (
  id text PRIMARY KEY,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  asset_id text NOT NULL,
  asset_name text NOT NULL DEFAULT '',
  disposition text NOT NULL CHECK (disposition IN ('patch_section', 'rebuild_skeleton', 'store_only')),
  section_id text,
  affected_section_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'applied', 'failed')),
  note text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz,
  failed_at timestamptz
);

CREATE INDEX IF NOT EXISTS material_appends_course_idx
  ON material_appends (course_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS material_appends_dedupe_idx
  ON material_appends (course_id, asset_id, disposition, COALESCE(section_id, ''))
  WHERE state <> 'failed';
