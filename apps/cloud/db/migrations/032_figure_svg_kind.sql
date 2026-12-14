-- ============================================================
-- 032 图示第四路：自由教学矢量图 figures.kind = 'svg'（arch/05 §8 / arch/06 §3.1）
--
--   svg 路由模型自绘结构/逻辑/周期示意图，服务端清洗器（元素与属性白名单 +
--   主题变量颜色）放行后才落库，因此本表只需放宽 kind 取值域——正文与渲染
--   仍走既有的 svg 列（diagram 渲好的 SVG 与 svg 自由矢量图共用）。
--
-- 不变量：
--   - figures_kind_check 仍是 (course_id, section_id, kind, caption) 覆盖更新锚点
--     的前提之一，kind 取值域只增不减（回滚会拒掉已落库的 svg 行）。
-- 回滚：ALTER TABLE figures DROP CONSTRAINT IF EXISTS figures_kind_check;
--       ALTER TABLE figures ADD CONSTRAINT figures_kind_check
--         CHECK (kind IN ('keyframe', 'diagram', 'generated'));
--       （仅在确认无 kind='svg' 行时才可回滚）
-- ============================================================

ALTER TABLE figures DROP CONSTRAINT IF EXISTS figures_kind_check;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'figures'::regclass AND conname = 'figures_kind_check'
  ) THEN
    ALTER TABLE figures
      ADD CONSTRAINT figures_kind_check
      CHECK (kind IN ('keyframe', 'diagram', 'generated', 'svg'));
  END IF;
END
$$;
