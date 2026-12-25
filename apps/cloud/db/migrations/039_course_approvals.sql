-- ============================================================
-- 039 课程签批与发布（教师端需求 T18；arch/05 §12）
--
-- 契约：packages/contracts/src/publish.ts。
-- 口径：
--   签批记签批时刻的 full + structural 指纹：结构指纹一致即 signed，
--   措辞/换图等非结构改动不失效；结构变化转 stale 需重签（重签另起新行）。
--   同内容重复签批只留一行（唯一索引防重放）。
--   发布/下线动作各记一行流水；下线保留审批记录（内容未变可再发布）。
-- ============================================================

CREATE TABLE IF NOT EXISTS approvals (
  id                     text PRIMARY KEY,
  course_id              text NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  gate                   text NOT NULL DEFAULT 'final' CHECK (gate IN ('final')),
  verdict                text NOT NULL DEFAULT 'approved' CHECK (verdict IN ('approved')),
  fingerprint            text NOT NULL,
  structural_fingerprint text NOT NULL,
  approver_id            text NOT NULL REFERENCES users (id),
  created_at             timestamptz NOT NULL DEFAULT now()
);

-- 同内容重复签批只留一行。
CREATE UNIQUE INDEX IF NOT EXISTS approvals_content_key
  ON approvals (course_id, fingerprint, structural_fingerprint);
CREATE INDEX IF NOT EXISTS approvals_course_idx ON approvals (course_id, created_at DESC);

CREATE TABLE IF NOT EXISTS course_publications (
  id          text PRIMARY KEY,
  course_id   text NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  action      text NOT NULL CHECK (action IN ('publish', 'unpublish')),
  fingerprint text NOT NULL,
  actor_id    text NOT NULL REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS course_publications_course_idx
  ON course_publications (course_id, created_at DESC);
