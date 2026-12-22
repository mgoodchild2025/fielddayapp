-- Player cards: service role only.
--
-- The app reads and writes this table only with the service role, which
-- bypasses RLS and applies each player's own choice about who sees their card.
-- No page needs a public policy.
ALTER TABLE public.player_bios ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "player_bios_read" ON public.player_bios;

DROP POLICY IF EXISTS "player_bios_service_all" ON public.player_bios;
CREATE POLICY "player_bios_service_all" ON public.player_bios
  FOR ALL TO service_role USING (true) WITH CHECK (true);
