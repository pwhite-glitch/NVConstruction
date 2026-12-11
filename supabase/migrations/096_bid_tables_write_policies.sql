-- Migration 096 (prompt 143b): write policies on the bid tables for the Bot API.
--
-- STATUS: PROPOSED — written, NOT applied by the author. Applied separately after review.
-- Approved by Peyton (Thu 12/10, 11:17 PM CT): "Yes, apply 096_bid_tables_write_policies.sql".
-- Idempotent (each policy is dropped if it exists, then created). Runs in one transaction.
--
-- Purpose
--   The Bot API (/api/bot/v1/bid-*) reads and writes through the bot's own RLS client, never
--   the service role. Live, bid_packages / bid_invitations / bid_submissions have a SELECT
--   policy only, and bid_leveling_entries has RLS on with zero policies. So a bot's INSERT is
--   refused (42501) and its UPDATE matches 0 rows, and the scope-item DELETE guard cannot see
--   the leveling entries it must count. This adds:
--     bid96_packages_insert / _update        on bid_packages
--     bid96_invitations_insert / _update     on bid_invitations
--     bid96_submissions_insert / _update     on bid_submissions
--       → office writers: pm, principal, apm, admin (super reads only, as lib/bid-access.js)
--     bid96_leveling_select                  on bid_leveling_entries
--       → office readers: pm, principal, apm, super, admin
--   Per-package rules (an APM only on packages whose allowed_users lists them, locked
--   packages, no awarding) are enforced in the API, as for the portal's own routes.
--
-- What this does NOT do
--   - No DELETE policy on any table (packages, invitations, submissions stay undeletable
--     outside the service role); no FOR ALL policy.
--   - Does not touch bid_packages_select, bid_invitations_select, bid_submissions_select,
--     bid_plans_*, bid_rfis_*, the bid_scope_items policies from 095, or any sub-facing policy.
--   - No ALTER TABLE, no table created or dropped, RLS is not enabled/disabled/forced,
--     no GRANT / REVOKE, no functions, no triggers, no data changes.
--   - No INSERT / UPDATE / DELETE policy on bid_leveling_entries (still service-role
--     /api/bid-leveling only).
--
-- Depends only on public.get_my_role() (already live: SECURITY DEFINER, returns the caller's
-- profiles.role).
--
-- Rollback (run manually only if needed):
-- BEGIN;
-- DROP POLICY IF EXISTS bid96_packages_insert ON public.bid_packages;
-- DROP POLICY IF EXISTS bid96_packages_update ON public.bid_packages;
-- DROP POLICY IF EXISTS bid96_invitations_insert ON public.bid_invitations;
-- DROP POLICY IF EXISTS bid96_invitations_update ON public.bid_invitations;
-- DROP POLICY IF EXISTS bid96_submissions_insert ON public.bid_submissions;
-- DROP POLICY IF EXISTS bid96_submissions_update ON public.bid_submissions;
-- DROP POLICY IF EXISTS bid96_leveling_select ON public.bid_leveling_entries;
-- COMMIT;
--
-- Verify (after applying):
-- SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
--   FROM pg_policies
--  WHERE schemaname = 'public' AND policyname LIKE 'bid96_%'
--  ORDER BY tablename, policyname;

BEGIN;

DROP POLICY IF EXISTS bid96_packages_insert ON public.bid_packages;
CREATE POLICY bid96_packages_insert ON public.bid_packages
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.get_my_role() = ANY (ARRAY['pm','principal','apm','admin']));

DROP POLICY IF EXISTS bid96_packages_update ON public.bid_packages;
CREATE POLICY bid96_packages_update ON public.bid_packages
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.get_my_role() = ANY (ARRAY['pm','principal','apm','admin']))
  WITH CHECK (public.get_my_role() = ANY (ARRAY['pm','principal','apm','admin']));

DROP POLICY IF EXISTS bid96_invitations_insert ON public.bid_invitations;
CREATE POLICY bid96_invitations_insert ON public.bid_invitations
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.get_my_role() = ANY (ARRAY['pm','principal','apm','admin']));

DROP POLICY IF EXISTS bid96_invitations_update ON public.bid_invitations;
CREATE POLICY bid96_invitations_update ON public.bid_invitations
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.get_my_role() = ANY (ARRAY['pm','principal','apm','admin']))
  WITH CHECK (public.get_my_role() = ANY (ARRAY['pm','principal','apm','admin']));

DROP POLICY IF EXISTS bid96_submissions_insert ON public.bid_submissions;
CREATE POLICY bid96_submissions_insert ON public.bid_submissions
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (public.get_my_role() = ANY (ARRAY['pm','principal','apm','admin']));

DROP POLICY IF EXISTS bid96_submissions_update ON public.bid_submissions;
CREATE POLICY bid96_submissions_update ON public.bid_submissions
  AS PERMISSIVE FOR UPDATE TO authenticated
  USING (public.get_my_role() = ANY (ARRAY['pm','principal','apm','admin']))
  WITH CHECK (public.get_my_role() = ANY (ARRAY['pm','principal','apm','admin']));

DROP POLICY IF EXISTS bid96_leveling_select ON public.bid_leveling_entries;
CREATE POLICY bid96_leveling_select ON public.bid_leveling_entries
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (public.get_my_role() = ANY (ARRAY['pm','principal','apm','super','admin']));

COMMIT;
