-- ============================================================
-- 033 生成式互动课件 interactive-artifact（arch/06 §7.1 轨道 B / §12）
--
--   第 12 类课件：单文件 HTML/CSS/SVG/JS，只在零信任 iframe 沙箱里运行。
--   落库口径与回放课件同构——互动实验的覆盖键 key（服务端归一：小写、
--   下划线转连字符）存进 code 列，复用既有覆盖键 UNIQUE (course_id,
--   section_id, type, code) 做 ON CONFLICT 幂等 upsert（同节同 key 覆盖写，
--   version+1），不另开索引。
--
-- 不变量：
--   - widget_specs_type_check 取值域只增不减（回滚会拒掉已落库的 artifact 行）；
--   - code 的有无与类型绑定：回放类必填 6 位代码、互动实验必填归一后的 key
--     （^[a-z0-9][a-z0-9-]{0,39}$，与 widget_specs 契约同口径）、其余类型必须 NULL；
--   - 每节互动实验 ≤ 2 份由服务端配额把关（artifact_quota_exceeded），表不设限。
-- 回滚：ALTER TABLE widget_specs DROP CONSTRAINT IF EXISTS widget_specs_type_check;
--       ALTER TABLE widget_specs ADD CONSTRAINT widget_specs_type_check
--         CHECK (type IN (…11 类…));
--       ALTER TABLE widget_specs DROP CONSTRAINT IF EXISTS widget_specs_code_check;
--       ALTER TABLE widget_specs ADD CONSTRAINT widget_specs_code_check
--         CHECK ((type = 'bar-replay-decision' AND code ~ '^[0-9]{6}$')
--           OR (type <> 'bar-replay-decision' AND code IS NULL));
--       （仅在确认无 type='interactive-artifact' 行时才可回滚）
-- ============================================================

ALTER TABLE widget_specs DROP CONSTRAINT IF EXISTS widget_specs_type_check;
ALTER TABLE widget_specs DROP CONSTRAINT IF EXISTS widget_specs_code_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'widget_specs'::regclass AND conname = 'widget_specs_type_check'
  ) THEN
    ALTER TABLE widget_specs
      ADD CONSTRAINT widget_specs_type_check
      CHECK (type IN (
        'kline-annotator', 'pattern-quiz', 'mcq-quiz', 'step-reveal', 'calc-trainer',
        'flashcards', 'checklist', 'timeline-explorer', 'image-juxtaposition',
        'branching-scenario', 'bar-replay-decision', 'interactive-artifact'
      ));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'widget_specs'::regclass AND conname = 'widget_specs_code_check'
  ) THEN
    ALTER TABLE widget_specs
      ADD CONSTRAINT widget_specs_code_check
      CHECK (
        (type = 'bar-replay-decision' AND code ~ '^[0-9]{6}$')
        OR (type = 'interactive-artifact' AND code ~ '^[a-z0-9][a-z0-9-]{0,39}$')
        OR (type NOT IN ('bar-replay-decision', 'interactive-artifact') AND code IS NULL)
      );
  END IF;
END
$$;
