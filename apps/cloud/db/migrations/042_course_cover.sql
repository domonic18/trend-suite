-- ============================================================
-- 042 课程封面：教师上传的封面图对象键（NULL = 无封面，两端走首字块回退）。
--
-- 键形态 covers/<courseId>/cover.<ext>（扩展名按字节魔数命名，见
-- server/content/service.ts）；学员端与教师端读路径走签名媒体地址。
-- ============================================================

ALTER TABLE courses ADD COLUMN IF NOT EXISTS cover_path text;
