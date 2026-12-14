-- Migration 097: portal-issued password links that stay valid for 30 days (prompt151).
--
-- STATUS: PROPOSED — written, NOT applied. Apply only after Peyton okays it by name:
--   097_password_link_tokens
-- No data changes. Idempotent (safe to run twice). Does not edit any other migration.
--
-- Why: Supabase's own recovery / invite links (auth.admin.generateLink) are single-use and
-- cap at 24 hours (we run them at 1 hour). Peyton wants reset links and sub-portal invite
-- links good for about a month. The portal now issues its own link:
--   https://portal.nv.construction/set-password?token=<43-char base64url>
-- Only the SHA-256 hex of the token is stored here; the raw token exists only in the email.
--
-- What this adds: public.password_link_tokens
--   id          uuid pk
--   user_id     uuid  -> auth.users (ON DELETE CASCADE): the account the link sets a password for
--   token_hash  text  UNIQUE, 64 lowercase hex chars (SHA-256 of the raw token)
--   purpose     text  'reset' | 'invite'
--   expires_at  timestamptz: created + 30 days (set by the server)
--   used_at     timestamptz: set when the link is used OR replaced by a newer link
--                (single use: the server does UPDATE ... SET used_at = now() WHERE token_hash = $1
--                 AND used_at IS NULL AND expires_at >= now() RETURNING ... and acts only on a hit)
--   created_at  timestamptz default now()
--   created_by  uuid  -> auth.users (ON DELETE SET NULL): who issued it (null for the public
--                "Forgot password" route)
--   One live (unused) link per user + purpose: a partial UNIQUE index enforces it; the server
--   marks older unused rows used before inserting a new one.
--   RLS enabled with NO policies; anon / authenticated have no grants (service role only).
--
-- Code that uses it: lib/password-link-tokens.js. Until this is applied the table is missing
-- and the routes fall back to the old Supabase links (1 hour), so shipping the code first is safe.
--
-- ROLLBACK: /workspace/portal-fixes/prompt151-revert.sql
--   DROP TABLE IF EXISTS public.password_link_tokens;

CREATE TABLE IF NOT EXISTS public.password_link_tokens (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  token_hash  text        NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  purpose     text        NOT NULL CHECK (purpose IN ('reset', 'invite')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid        REFERENCES auth.users (id) ON DELETE SET NULL
);

-- At most one live link per person and purpose.
CREATE UNIQUE INDEX IF NOT EXISTS password_link_tokens_one_live_idx
  ON public.password_link_tokens (user_id, purpose)
  WHERE used_at IS NULL;

CREATE INDEX IF NOT EXISTS password_link_tokens_user_idx
  ON public.password_link_tokens (user_id);

CREATE INDEX IF NOT EXISTS password_link_tokens_expires_idx
  ON public.password_link_tokens (expires_at);

ALTER TABLE public.password_link_tokens ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: only the service role (which bypasses RLS) may touch it.
REVOKE ALL ON TABLE public.password_link_tokens FROM PUBLIC;
REVOKE ALL ON TABLE public.password_link_tokens FROM anon, authenticated;
GRANT ALL ON TABLE public.password_link_tokens TO service_role;
