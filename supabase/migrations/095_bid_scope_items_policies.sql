-- Migration 095 (prompt 142): row-level security policies for public.bid_scope_items.
--
-- STATUS: PROPOSED — written, NOT applied. Peyton applies it by hand.
-- Idempotent (safe to run twice). Runs in one transaction.
--
-- Why
--   bid_scope_items has RLS ON and ZERO policies live, while authenticated holds the table
--   GRANTs. So from the browser (app/bid/[id]/page.js, anon key + user session):
--     - Scope tab → Add item (INSERT) fails 42501 "new row violates row-level security policy";
--     - saveItem (UPDATE) and deleteItem (DELETE) silently match 0 rows;
--     - loadAll (SELECT) returns [] for every role, so the invitation Trade dropdown only
--       shows "All trades".
--
-- Role split (same role list as the live bid_packages_select / bid_plans_select policies)
--   SELECT                  : pm, principal, apm, super, admin
--   INSERT / UPDATE / DELETE: pm, principal, apm, admin   (super reads only, no writes —
--                             matches lib/bid-access.js "Super: read all, no writes")
--   'principal' is the company Owner (UI "Owner"). The DB role 'owner' is the client /
--   building owner and gets NO access; sub roles (incl. sub_estimator) get NO access.
--
-- Depends only on public.get_my_role() (already live: SECURITY DEFINER, returns the
-- caller's profiles.role). Does NOT depend on migration 054 (not applied) or its helpers.
-- RLS is already enabled; no grants, tables or other tables are touched.
-- bid_leveling_entries deliberately keeps zero policies (service-role /api/bid-leveling only).
--
-- Rollback (run manually only if needed):
-- BEGIN;
-- DROP POLICY IF EXISTS "bid_scope_items_select" ON public.bid_scope_items;
-- DROP POLICY IF EXISTS "bid_scope_items_insert" ON public.bid_scope_items;
-- DROP POLICY IF EXISTS "bid_scope_items_update" ON public.bid_scope_items;
-- DROP POLICY IF EXISTS "bid_scope_items_delete" ON public.bid_scope_items;
-- COMMIT;
--
-- Verify (after applying):
-- SELECT policyname, permissive, roles, cmd, qual, with_check
--   FROM pg_policies
--  WHERE schemaname = 'public' AND tablename = 'bid_scope_items'
--  ORDER BY policyname;

BEGIN;

DROP POLICY IF EXISTS "bid_scope_items_select" ON public.bid_scope_items;
CREATE POLICY "bid_scope_items_select" ON public.bid_scope_items
  FOR SELECT TO authenticated
  USING (public.get_my_role() IN ('pm', 'principal', 'apm', 'super', 'admin'));

DROP POLICY IF EXISTS "bid_scope_items_insert" ON public.bid_scope_items;
CREATE POLICY "bid_scope_items_insert" ON public.bid_scope_items
  FOR INSERT TO authenticated
  WITH CHECK (public.get_my_role() IN ('pm', 'principal', 'apm', 'admin'));

DROP POLICY IF EXISTS "bid_scope_items_update" ON public.bid_scope_items;
CREATE POLICY "bid_scope_items_update" ON public.bid_scope_items
  FOR UPDATE TO authenticated
  USING (public.get_my_role() IN ('pm', 'principal', 'apm', 'admin'))
  WITH CHECK (public.get_my_role() IN ('pm', 'principal', 'apm', 'admin'));

DROP POLICY IF EXISTS "bid_scope_items_delete" ON public.bid_scope_items;
CREATE POLICY "bid_scope_items_delete" ON public.bid_scope_items
  FOR DELETE TO authenticated
  USING (public.get_my_role() IN ('pm', 'principal', 'apm', 'admin'));

COMMIT;
