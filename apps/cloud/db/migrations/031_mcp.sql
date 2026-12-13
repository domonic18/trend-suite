-- ============================================================
-- 031 MCP 双向服务表（运营台需求 §8 / arch/03 §2.1 & §2.4）
--
--   api_tokens    对外 /v1/mcp 无状态服务的 API 令牌（仅存 SHA-256 哈希与前缀，
--                 支持只读 read 与受控读写 read_write 两档权限及吊销/过期）。
--   mcp_servers   接入的第三方 MCP 服务（Streamable HTTP / 旧版 SSE），
--                 密钥 AES-GCM 加密存库、支持按车道（chat/section）独立挂载与
--                 乐观锁 revision 防写冲突。
--
-- 不变量：
--   - api_tokens.token_hash 全局唯一，明文令牌永不落库。
--   - mcp_servers.lanes 为 {'chat','section'} 的非空子集；revision >= 1。
-- 回滚：DROP TABLE IF EXISTS mcp_servers; DROP TABLE IF EXISTS api_tokens;
-- ============================================================

CREATE TABLE IF NOT EXISTS api_tokens (
  id            text PRIMARY KEY,
  owner_id      text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name          text NOT NULL,
  description   text,
  token_hash    text NOT NULL UNIQUE,
  prefix        text NOT NULL,
  scope         text NOT NULL DEFAULT 'read' CHECK (scope IN ('read', 'read_write')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  expires_at    timestamptz,
  revoked_at    timestamptz
);

CREATE INDEX IF NOT EXISTS api_tokens_owner_created_idx
  ON api_tokens (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS api_tokens_prefix_idx
  ON api_tokens (prefix);

CREATE TABLE IF NOT EXISTS mcp_servers (
  id                  text PRIMARY KEY,
  name                text NOT NULL,
  transport           text NOT NULL CHECK (transport IN ('streamable_http', 'sse')),
  url                 text NOT NULL,
  auth_kind           text NOT NULL DEFAULT 'none' CHECK (auth_kind IN ('none', 'bearer')),
  auth_secret         text,
  auth_hint           text,
  lanes               text[] NOT NULL DEFAULT ARRAY['chat', 'section']::text[]
                        CHECK (
                          cardinality(lanes) >= 1
                          AND lanes <@ ARRAY['chat', 'section']::text[]
                        ),
  enabled             boolean NOT NULL DEFAULT true,
  tools               jsonb NOT NULL DEFAULT '[]'::jsonb,
  tools_refreshed_at  timestamptz,
  last_test           jsonb,
  revision            integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_by          text REFERENCES users (id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mcp_servers_enabled_idx
  ON mcp_servers (enabled)
  WHERE enabled = true;
