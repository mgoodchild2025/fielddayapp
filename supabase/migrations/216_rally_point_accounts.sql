-- Rally Point (the volleyball game at fielddayapp.ca/rally-point): what a Fieldday account keeps from the game.
--   rally_point_players  — the account's Locker room player and Teams-screen team, so they follow the player to any device
--   rally_point_matches  — one row per online match (id chosen by the hosting browser), confirmed once both teams agree
--   rally_point_reports  — each signed-in player's report of a match: their team, the final score, their own numbers
--   rally_point_records  — the running record, credited ONLY from confirmed matches (a report from each team with the
--                          same final score), so one person can't post wins for themselves
-- Written and read only by the app's service role (route handlers under /api/rally-point); the game never talks to
-- these tables directly.

CREATE TABLE IF NOT EXISTS public.rally_point_players (
  user_id    uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  look       jsonb,
  team       jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rally_point_matches (
  id           uuid PRIMARY KEY,
  mode         text NOT NULL CHECK (mode IN ('1v1', '2v2')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  final        jsonb  -- [sets team 0, sets team 1, points team 0, points team 1] in the host's frame, once confirmed
);

CREATE TABLE IF NOT EXISTS public.rally_point_reports (
  match_id   uuid NOT NULL REFERENCES public.rally_point_matches(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  team       smallint NOT NULL CHECK (team IN (0, 1)),
  final      jsonb NOT NULL,
  stats      jsonb NOT NULL,
  credited   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, user_id)
);
CREATE INDEX IF NOT EXISTS rally_point_reports_user_idx ON public.rally_point_reports (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.rally_point_records (
  user_id    uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  matches    integer NOT NULL DEFAULT 0,
  wins       integer NOT NULL DEFAULT 0,
  losses     integer NOT NULL DEFAULT 0,
  aces       integer NOT NULL DEFAULT 0,
  kills      integer NOT NULL DEFAULT 0,
  blocks     integer NOT NULL DEFAULT 0,
  perfects   integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Credit one report to its player's record (once).
CREATE OR REPLACE FUNCTION public.rally_point_credit(p_match uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r public.rally_point_reports%ROWTYPE;
  won boolean;
  f jsonb;
BEGIN
  SELECT * INTO r FROM public.rally_point_reports WHERE match_id = p_match AND user_id = p_user FOR UPDATE;
  IF NOT FOUND OR r.credited THEN RETURN; END IF;
  f := r.final;
  -- the winner: more sets, else (a one-set match) more points
  IF (f->>0)::int <> (f->>1)::int THEN won := ((f->>0)::int > (f->>1)::int) = (r.team = 0);
  ELSE won := ((f->>2)::int > (f->>3)::int) = (r.team = 0);
  END IF;
  INSERT INTO public.rally_point_records AS rec (user_id, matches, wins, losses, aces, kills, blocks, perfects, updated_at)
  VALUES (p_user, 1, CASE WHEN won THEN 1 ELSE 0 END, CASE WHEN won THEN 0 ELSE 1 END,
          COALESCE((r.stats->>'aces')::int, 0), COALESCE((r.stats->>'kills')::int, 0),
          COALESCE((r.stats->>'blocks')::int, 0), COALESCE((r.stats->>'perfects')::int, 0), now())
  ON CONFLICT (user_id) DO UPDATE SET
    matches = rec.matches + 1, wins = rec.wins + EXCLUDED.wins, losses = rec.losses + EXCLUDED.losses,
    aces = rec.aces + EXCLUDED.aces, kills = rec.kills + EXCLUDED.kills, blocks = rec.blocks + EXCLUDED.blocks,
    perfects = rec.perfects + EXCLUDED.perfects, updated_at = now();
  UPDATE public.rally_point_reports SET credited = true WHERE match_id = p_match AND user_id = p_user;
END $$;

-- File a report. Returns 'confirmed' (counted), 'pending' (waiting for the other team), 'disputed' (the other team
-- reported a different score), 'duplicate', 'mismatch' (the match id belongs to another kind of match) or 'stale'.
-- The match row is locked, so two reports arriving together can't both miss each other.
CREATE OR REPLACE FUNCTION public.rally_point_report(p_match uuid, p_mode text, p_user uuid, p_team smallint, p_final jsonb, p_stats jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m public.rally_point_matches%ROWTYPE;
  rid uuid;
BEGIN
  INSERT INTO public.rally_point_matches (id, mode) VALUES (p_match, p_mode) ON CONFLICT (id) DO NOTHING;
  SELECT * INTO m FROM public.rally_point_matches WHERE id = p_match FOR UPDATE;
  IF m.mode <> p_mode THEN RETURN 'mismatch'; END IF;
  IF m.created_at < now() - interval '6 hours' THEN RETURN 'stale'; END IF;
  INSERT INTO public.rally_point_reports (match_id, user_id, team, final, stats)
  VALUES (p_match, p_user, p_team, p_final, p_stats) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 'duplicate'; END IF;
  IF m.confirmed_at IS NOT NULL THEN
    IF m.final = p_final THEN PERFORM public.rally_point_credit(p_match, p_user); RETURN 'confirmed'; END IF;
    RETURN 'disputed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.rally_point_reports WHERE match_id = p_match AND team <> p_team AND final = p_final) THEN
    UPDATE public.rally_point_matches SET confirmed_at = now(), final = p_final WHERE id = p_match;
    FOR rid IN SELECT user_id FROM public.rally_point_reports WHERE match_id = p_match AND final = p_final LOOP
      PERFORM public.rally_point_credit(p_match, rid);
    END LOOP;
    RETURN 'confirmed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.rally_point_reports WHERE match_id = p_match AND team <> p_team) THEN RETURN 'disputed'; END IF;
  RETURN 'pending';
END $$;

REVOKE ALL ON FUNCTION public.rally_point_credit(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rally_point_report(uuid, text, uuid, smallint, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rally_point_report(uuid, text, uuid, smallint, jsonb, jsonb) TO service_role;

ALTER TABLE public.rally_point_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rally_point_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rally_point_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rally_point_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rally_point_players, public.rally_point_matches, public.rally_point_reports, public.rally_point_records FROM anon, authenticated;
DROP POLICY IF EXISTS rally_point_players_service_role ON public.rally_point_players;
CREATE POLICY rally_point_players_service_role ON public.rally_point_players FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rally_point_matches_service_role ON public.rally_point_matches;
CREATE POLICY rally_point_matches_service_role ON public.rally_point_matches FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rally_point_reports_service_role ON public.rally_point_reports;
CREATE POLICY rally_point_reports_service_role ON public.rally_point_reports FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rally_point_records_service_role ON public.rally_point_records;
CREATE POLICY rally_point_records_service_role ON public.rally_point_records FOR ALL TO service_role USING (true) WITH CHECK (true);
