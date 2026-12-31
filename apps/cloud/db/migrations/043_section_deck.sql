-- ============================================================
-- 043 页版课件（deck，arch/06 §14）：
--   courses.courseware_format  课程级课件格式（dsl 文章版 / deck 页版），决定之后
--                              重产的节走哪条生产车道；已产出的节保持原格式。
--   sections.body_format       本节实际存的格式（dsl / deck），与 body 互斥：
--                              deck 节 body 为 NULL，内容在 deck_* 列。
--   sections.deck_html         作者片段经白名单清洗后的 HTML（不含外壳、行情与关键帧）。
--   sections.deck_text         片段的纯文本（问答检索与质量复核读，不渲染）。
--   sections.deck_kit_version  落库时的套件版本。
--   sections.deck_meta         { objectives[], takeaways[], pages, version }。
-- 不变量：body_format='deck' ⇔ deck_html IS NOT NULL；整页不落库（读取时现场装配）。
-- 回滚：deck 节改回文章版需重产（body 列为空），不提供自动回填。
-- ============================================================

ALTER TABLE courses ADD COLUMN IF NOT EXISTS courseware_format text NOT NULL DEFAULT 'dsl';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'courses_courseware_format_check') THEN
    ALTER TABLE courses
      ADD CONSTRAINT courses_courseware_format_check CHECK (courseware_format IN ('dsl', 'deck'));
  END IF;
END $$;

ALTER TABLE sections
  ADD COLUMN IF NOT EXISTS body_format text NOT NULL DEFAULT 'dsl',
  ADD COLUMN IF NOT EXISTS deck_html text,
  ADD COLUMN IF NOT EXISTS deck_text text,
  ADD COLUMN IF NOT EXISTS deck_kit_version integer,
  ADD COLUMN IF NOT EXISTS deck_meta jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sections_body_format_check') THEN
    ALTER TABLE sections
      ADD CONSTRAINT sections_body_format_check CHECK (body_format IN ('dsl', 'deck'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sections_deck_body_check') THEN
    ALTER TABLE sections
      ADD CONSTRAINT sections_deck_body_check CHECK (
        (body_format = 'dsl' AND deck_html IS NULL) OR (body_format = 'deck' AND deck_html IS NOT NULL AND body IS NULL)
      );
  END IF;
END $$;
