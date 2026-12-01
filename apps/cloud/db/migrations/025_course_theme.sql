-- 课程主题色（教师端需求，仿 ai-presentaions 主题板）：课件呈现按主题色渲染，
-- 教师在节预览页与制作台切换，存课程级。默认经典蓝（classic）。
ALTER TABLE courses ADD COLUMN IF NOT EXISTS theme text NOT NULL DEFAULT 'classic';
