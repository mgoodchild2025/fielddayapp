-- Event organizers: service role only.
--
-- The app only uses this table with the service role, which bypasses RLS, so no
-- page needs these policies.
--
-- With RLS on and no policy, anon and authenticated see and write nothing. The
-- grants stay: a player_game_stats policy (087) looks this table up, and
-- without SELECT it would raise an error instead of matching nothing.
ALTER TABLE public.league_organizers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "league_organizers_public_read"        ON public.league_organizers;
DROP POLICY IF EXISTS "league_organizers_public_read_active" ON public.league_organizers;
DROP POLICY IF EXISTS "league_organizers_read"               ON public.league_organizers;
DROP POLICY IF EXISTS "league_organizers_read_own"           ON public.league_organizers;
DROP POLICY IF EXISTS "league_organizers_self_read"          ON public.league_organizers;
DROP POLICY IF EXISTS "league_organizers_admin_write"        ON public.league_organizers;
DROP POLICY IF EXISTS "league_organizers_admin_manage"       ON public.league_organizers;

DROP POLICY IF EXISTS "league_organizers_service_all" ON public.league_organizers;
CREATE POLICY "league_organizers_service_all" ON public.league_organizers
  FOR ALL TO service_role USING (true) WITH CHECK (true);
