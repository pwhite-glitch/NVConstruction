-- Migration 100: allow a bot to have more than one live API key (prompt 159).
-- Each key keeps its own label in bot_api_keys.label.
-- Does not change any key rows. RLS and grants from migration 036 stay as they are.
-- NOT applied automatically. Apply only with Peyton's explicit approval by name.
-- Rollback (only possible while every bot has at most one non-revoked key):
--   DROP INDEX IF EXISTS public.bot_api_keys_bot_user_id_live_idx;
--   CREATE UNIQUE INDEX IF NOT EXISTS bot_api_keys_one_live_per_bot_idx
--     ON public.bot_api_keys (bot_user_id) WHERE revoked_at IS NULL;
-- Do not re-run migrations/036_bot_api_keys.sql after this: it recreates the old unique index.

BEGIN;

DROP INDEX IF EXISTS public.bot_api_keys_one_live_per_bot_idx;

CREATE INDEX IF NOT EXISTS bot_api_keys_bot_user_id_live_idx
  ON public.bot_api_keys (bot_user_id) WHERE revoked_at IS NULL;

COMMIT;
