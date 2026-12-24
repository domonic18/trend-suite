-- ============================================================
-- 038 学员端 API：设备授权、额度账本、学习进度、问答幂等
--
-- 契约：packages/contracts/src/student.ts（跨端单一真相源）。
-- 口径：
--   令牌只存哈希——设备 access/refresh 令牌复用 sessions 表（kind 区分），
--   设备绑定关系在 devices 表，x-device-id 与令牌必须同属一台设备；
--   余额 = SUM(quota_ledger.delta)，不单独存余额字段（arch/07 §2）；
--   问答幂等键唯一索引防重放，只存问题哈希与响应，不存问题原文（arch/07 §2）。
-- ============================================================

-- ---------------------------------------------------------------- 设备
CREATE TABLE IF NOT EXISTS devices (
  id         text PRIMARY KEY,
  user_id    text NOT NULL,
  label      text,
  status     text NOT NULL DEFAULT 'active',
  last_seen  timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT devices_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT devices_status_check CHECK (status IN ('active', 'revoked'))
);

CREATE INDEX IF NOT EXISTS devices_user_idx ON devices (user_id);

-- 设备码授权尝试：一次授权尝试一条，批准后绑定 user_id 并换发 grant。
CREATE TABLE IF NOT EXISTS device_codes (
  device_code   text PRIMARY KEY,
  user_code     text NOT NULL,
  user_id       text,
  status        text NOT NULL DEFAULT 'pending',
  expires_at    timestamptz NOT NULL,
  last_poll_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT device_codes_user_code_key UNIQUE (user_code),
  CONSTRAINT device_codes_status_check CHECK (status IN ('pending', 'approved', 'denied', 'used', 'expired'))
);

CREATE INDEX IF NOT EXISTS device_codes_user_code_idx ON device_codes (user_code);

-- 会话表扩展：kind 区分 web 会话与设备 access/refresh 令牌；device_id 绑定设备。
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'web';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS device_id text;

CREATE INDEX IF NOT EXISTS sessions_device_idx ON sessions (device_id);

-- ---------------------------------------------------------------- 额度账本（arch/07 §2）
CREATE TABLE IF NOT EXISTS quota_ledger (
  id              text PRIMARY KEY,
  user_id         text NOT NULL,
  delta           integer NOT NULL,
  reason          text NOT NULL,
  ref_id          text,
  idempotency_key text,
  summary         text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quota_ledger_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

-- 同一幂等键只扣一次：qa:<requestId> 与充值回调等共用这条唯一索引。
CREATE UNIQUE INDEX IF NOT EXISTS quota_ledger_idempotency_key
  ON quota_ledger (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS quota_ledger_user_idx ON quota_ledger (user_id, created_at DESC);

-- ---------------------------------------------------------------- 学习进度（幂等、时长取最大、完成不回退）
CREATE TABLE IF NOT EXISTS student_progress (
  user_id     text NOT NULL,
  course_id   text NOT NULL,
  section_id  text NOT NULL,
  position_ms integer NOT NULL DEFAULT 0,
  completed   boolean NOT NULL DEFAULT false,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT student_progress_pk PRIMARY KEY (user_id, course_id, section_id),
  CONSTRAINT student_progress_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT student_progress_course_fkey FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE
);

-- ---------------------------------------------------------------- 问答幂等（只存哈希与响应，不存问题原文）
CREATE TABLE IF NOT EXISTS qa_requests (
  id              text PRIMARY KEY,
  user_id         text NOT NULL,
  idempotency_key text NOT NULL,
  question_hash   text NOT NULL,
  section_id      text,
  outcome         text NOT NULL,
  charged         integer NOT NULL DEFAULT 0,
  response        jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT qa_requests_user_key UNIQUE (user_id, idempotency_key),
  CONSTRAINT qa_requests_outcome_check CHECK (outcome IN ('answered', 'not_covered'))
);

