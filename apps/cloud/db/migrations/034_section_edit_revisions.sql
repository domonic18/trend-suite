-- ============================================================
-- 034 轻量编辑：修订留痕表 + 图示第五路 kind = 'uploaded'（教师端需求 T17 / arch/05 §12 / arch/03）
--
--   section_edit_revisions 记每笔落库的轻量编辑（正文 / 换图 / 删图 / 上传 / K 线 / 回退）：
--   before_snapshot / after_snapshot 只在服务端，教师面看摘要；回退 = 取 before_snapshot
--   走同一条保存管线并记 kind='revert'。
--   figures.kind 放宽出 'uploaded'（教师本地上传图，字节落本地媒体目录、path 指向文件）。
--
-- 不变量：
--   - figures_kind_check 仍是 (course_id, section_id, kind, caption) 覆盖更新锚点
--     的前提之一，kind 取值域只增不减（回滚会拒掉已落库的 uploaded 行）。
-- 回滚：DROP TABLE IF EXISTS section_edit_revisions;
--       ALTER TABLE figures DROP CONSTRAINT IF EXISTS figures_kind_check;
--       ALTER TABLE figures ADD CONSTRAINT figures_kind_check
--         CHECK (kind IN ('keyframe', 'diagram', 'generated', 'svg'));
--       （仅在确认无 kind='uploaded' 行时才可回滚）
-- ============================================================

CREATE TABLE IF NOT EXISTS section_edit_revisions (
  id               text PRIMARY KEY,
  course_id        text NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  section_id       text NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('body', 'figure_replace', 'figure_remove', 'figure_upload', 'kline', 'revert')),
  structural       boolean NOT NULL DEFAULT false,
  actor_id         text,
  actor_name       text NOT NULL,
  note             text NOT NULL DEFAULT '',
  before_snapshot  jsonb NOT NULL DEFAULT '{}'::jsonb,
  after_snapshot   jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS section_edit_revisions_section_idx
  ON section_edit_revisions (course_id, section_id, created_at DESC);

ALTER TABLE figures DROP CONSTRAINT IF EXISTS figures_kind_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'figures'::regclass AND conname = 'figures_kind_check'
  ) THEN
    ALTER TABLE figures
      ADD CONSTRAINT figures_kind_check
      CHECK (kind IN ('keyframe', 'diagram', 'generated', 'svg', 'uploaded'));
  END IF;
END
$$;
