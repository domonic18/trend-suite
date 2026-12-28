-- ============================================================
-- 040 账号手机号（运营台需求 A2；学员扫码登录按手机号检索授权）
--
-- 契约：packages/contracts/src/accounts.ts（accountPhone）。
-- 口径：手机号可空；非空全局唯一（部分唯一索引）；空串在服务端归一为 NULL。
-- ============================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS phone text;

CREATE UNIQUE INDEX IF NOT EXISTS users_phone_key ON users (phone) WHERE phone IS NOT NULL;
