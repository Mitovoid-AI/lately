-- 0022 — Personal API keys for Lately Pro (#54): read-only access to one's own saves for
-- agents and tools (the /v1 API and the /mcp server).
--
-- A key is "lately_" + 32 random URL-safe characters. Only its SHA-256 (hex) is stored, never
-- the key; the app shows the key once, then only its prefix (the first 12 characters), name,
-- created and last-used times. Revoking sets revoked_at: the key stops working at once and
-- stays listed, so every create and revoke is visible in the app. Keys work only while the
-- account holds a paid plan (checked on every call); they need no expiry. The API allows at
-- most 5 active keys per user.

create table if not exists public.api_keys (
  id            uuid primary key default gen_random_uuid(),
  auth_user_id  uuid not null references auth.users(id) on delete cascade,
  name          text not null check (char_length(btrim(name)) between 1 and 60),
  prefix        text not null check (char_length(prefix) = 12),
  key_hash      text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);

create index if not exists api_keys_user_idx on public.api_keys (auth_user_id, created_at desc);

alter table public.api_keys enable row level security;
revoke all on public.api_keys from anon, authenticated;
