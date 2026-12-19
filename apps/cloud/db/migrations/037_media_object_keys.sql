-- ============================================================
-- 037 媒体对象键统一：路径列从本地绝对路径改为存储对象键（arch/05 §3.2）
--
--   media_frames.path  /media/sources/<assetId>/frames/<atMs>.jpg
--                      → sources/<assetId>/frames/<atMs>.jpg
--   figures.path       /media/figures/<figureId>/<name>
--                      → figures/<figureId>/<name>
--
-- 对象键即相对路径，本地实现根目录下文件位置不变（sources/<id>/frames 与
-- figures/<id> 布局照旧），本迁移只改库、不动盘。
--
-- 幂等护栏：只匹配仍带前导路径的绝对形态（且不以对象键前缀开头），重跑零行。
-- 回滚：不可逆（旧绝对路径依赖部署机根目录，无保留价值）。
-- ============================================================

UPDATE media_frames
SET path = substring(path FROM '(sources/[^/]+/frames/[^/]+)$')
WHERE path ~ '/sources/[^/]+/frames/[^/]+$'
  AND path !~ '^sources/';

UPDATE figures
SET path = substring(path FROM '(figures/[^/]+/[^/]+)$')
WHERE path ~ '/figures/[^/]+/[^/]+$'
  AND path !~ '^figures/';
