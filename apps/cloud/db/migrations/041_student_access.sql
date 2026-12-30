-- ============================================================
-- 041 学员课程权限：学员默认未开通，运营开通后学习类接口放行。
--
-- 口径：
--   - 学员自助注册与运营新建的学员账号默认 course_access = false
--     （可登录，只看到未开通提示）；
--   - 存量学员账号视为已开通（升级前本来就能学习）——只在首次加列时回填，
--     避免重放把后来新建的未开通学员意外放开；
--   - 非学员角色不受该列约束（门禁只看学员）。
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'users' AND column_name = 'course_access'
  ) THEN
    ALTER TABLE users ADD COLUMN course_access boolean NOT NULL DEFAULT false;
    UPDATE users SET course_access = true WHERE role = 'student';
  END IF;
END
$$;
