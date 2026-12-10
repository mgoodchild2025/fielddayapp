-- KABOOM Volleyball ranked play (fielddayapp.ca/rally-point): a rating ladder for 1 v 1 online matches.
--   rally_point_ratings       — each player's rating (starts at 1000), ranked wins/losses and their highest rating
--   rally_point_ranked_starts — who started which ranked match (both players say so as it begins), so a player who
--                               leaves a ranked match early can be given the loss
-- A ranked match changes ratings only once it is CONFIRMED the usual way (a report from each player with the same
-- final score, rally_point_report in 216) and both reports were made from the ranked queue — or, when one player left,
-- by a forfeit claim from the player who stayed (rally_point_forfeit). One pair of players moves each other's ratings
-- at most 3 times in 24 hours, so two accounts can't farm points off each other.
-- Written and read only by the app's service role (/api/rally-point/*).

CREATE TABLE IF NOT EXISTS public.rally_point_ratings (
  user_id    uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  rating     integer NOT NULL DEFAULT 1000,
  wins       integer NOT NULL DEFAULT 0,
  losses     integer NOT NULL DEFAULT 0,
  peak       integer NOT NULL DEFAULT 1000,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rally_point_ratings_rank_idx ON public.rally_point_ratings (rating DESC, wins DESC);

ALTER TABLE public.rally_point_reports ADD COLUMN IF NOT EXISTS ranked boolean NOT NULL DEFAULT false;
ALTER TABLE public.rally_point_matches ADD COLUMN IF NOT EXISTS rated_at timestamptz;
ALTER TABLE public.rally_point_matches ADD COLUMN IF NOT EXISTS rated_pair text;      -- the two user ids, sorted, joined by ':'
ALTER TABLE public.rally_point_matches ADD COLUMN IF NOT EXISTS rating_change jsonb;   -- { "<user id>": +16, "<user id>": -16 } or { "capped": true }
CREATE INDEX IF NOT EXISTS rally_point_matches_pair_idx ON public.rally_point_matches (rated_pair, rated_at) WHERE rated_pair IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.rally_point_ranked_starts (
  match_id   uuid NOT NULL,
  user_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  team       smallint NOT NULL CHECK (team IN (0, 1)),
  forfeit    boolean NOT NULL DEFAULT false,  -- this player says the other one left
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, user_id)
);

-- Move two ratings for one result (Elo; K 40 for a player's first 10 ranked matches, then 24). Locks both rows.
-- Returns { "<winner>": +n, "<loser>": -n }, or { "capped": true } once this pair has moved each other 3 times in 24 h.
CREATE OR REPLACE FUNCTION public.rally_point_apply_rating(p_match uuid, p_winner uuid, p_loser uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  pair text := CASE WHEN p_winner::text < p_loser::text THEN p_winner::text || ':' || p_loser::text ELSE p_loser::text || ':' || p_winner::text END;
  w public.rally_point_ratings%ROWTYPE;
  l public.rally_point_ratings%ROWTYPE;
  e float8; dw int; dl int; ch jsonb;
BEGIN
  IF (SELECT count(*) FROM public.rally_point_matches WHERE rated_pair = pair AND rated_at > now() - interval '24 hours'
        AND NOT (rating_change ? 'capped')) >= 3 THEN
    ch := '{"capped": true}'::jsonb;
    UPDATE public.rally_point_matches SET rated_at = now(), rated_pair = pair, rating_change = ch WHERE id = p_match;
    RETURN ch;
  END IF;
  INSERT INTO public.rally_point_ratings (user_id) VALUES (p_winner), (p_loser) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO w FROM public.rally_point_ratings WHERE user_id = p_winner FOR UPDATE;
  SELECT * INTO l FROM public.rally_point_ratings WHERE user_id = p_loser FOR UPDATE;
  e := 1.0 / (1.0 + power(10.0, (l.rating - w.rating) / 400.0));            -- the winner's expected score
  dw := greatest(1, round(CASE WHEN w.wins + w.losses < 10 THEN 40 ELSE 24 END * (1.0 - e)));
  dl := greatest(1, round(CASE WHEN l.wins + l.losses < 10 THEN 40 ELSE 24 END * (1.0 - e)));
  UPDATE public.rally_point_ratings SET rating = rating + dw, wins = wins + 1, peak = greatest(peak, rating + dw), updated_at = now() WHERE user_id = p_winner;
  UPDATE public.rally_point_ratings SET rating = greatest(100, rating - dl), losses = losses + 1, updated_at = now() WHERE user_id = p_loser;
  ch := jsonb_build_object(p_winner::text, dw, p_loser::text, -dl);
  UPDATE public.rally_point_matches SET rated_at = now(), rated_pair = pair, rating_change = ch WHERE id = p_match;
  RETURN ch;
END $$;

-- Rate a confirmed ranked 1 v 1 (called after every ranked report; safe to call again: a rated match returns its change).
-- NULL while it can't be rated yet (not confirmed, or the other report isn't marked ranked).
CREATE OR REPLACE FUNCTION public.rally_point_rate(p_match uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m public.rally_point_matches%ROWTYPE;
  a public.rally_point_reports%ROWTYPE;
  b public.rally_point_reports%ROWTYPE;
  f jsonb; a_won boolean;
BEGIN
  SELECT * INTO m FROM public.rally_point_matches WHERE id = p_match FOR UPDATE;
  IF NOT FOUND OR m.mode <> '1v1' THEN RETURN NULL; END IF;
  IF m.rated_at IS NOT NULL THEN RETURN m.rating_change; END IF;
  IF m.confirmed_at IS NULL THEN RETURN NULL; END IF;
  IF (SELECT count(*) FROM public.rally_point_reports WHERE match_id = p_match AND final = m.final) <> 2 THEN RETURN NULL; END IF;
  SELECT * INTO a FROM public.rally_point_reports WHERE match_id = p_match AND final = m.final AND team = 0;
  SELECT * INTO b FROM public.rally_point_reports WHERE match_id = p_match AND final = m.final AND team = 1;
  IF a.user_id IS NULL OR b.user_id IS NULL OR a.user_id = b.user_id OR NOT a.ranked OR NOT b.ranked THEN RETURN NULL; END IF;
  f := m.final;
  IF (f->>0)::int <> (f->>1)::int THEN a_won := (f->>0)::int > (f->>1)::int; ELSE a_won := (f->>2)::int > (f->>3)::int; END IF;
  IF a_won THEN RETURN public.rally_point_apply_rating(p_match, a.user_id, b.user_id); END IF;
  RETURN public.rally_point_apply_rating(p_match, b.user_id, a.user_id);
END $$;

-- A ranked match began: each player says so (their team, in the host's frame). 'ok', or 'mismatch' if the match id is
-- already a different kind of match.
CREATE OR REPLACE FUNCTION public.rally_point_ranked_start(p_match uuid, p_user uuid, p_team smallint)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.rally_point_matches%ROWTYPE;
BEGIN
  INSERT INTO public.rally_point_matches (id, mode) VALUES (p_match, '1v1') ON CONFLICT (id) DO NOTHING;
  SELECT * INTO m FROM public.rally_point_matches WHERE id = p_match;
  IF m.mode <> '1v1' OR m.created_at < now() - interval '6 hours' THEN RETURN 'mismatch'; END IF;
  INSERT INTO public.rally_point_ranked_starts (match_id, user_id, team) VALUES (p_match, p_user, p_team) ON CONFLICT DO NOTHING;
  RETURN 'ok';
END $$;

-- The player who stayed says the other one left. Counts as a win for them only when: both players started this ranked
-- match on different teams, at least a minute ago; the match isn't rated or confirmed; the other player hasn't reported
-- or claimed a forfeit themselves. Returns the rating change, or 'disputed' / 'early' / 'unknown' (as jsonb strings).
CREATE OR REPLACE FUNCTION public.rally_point_forfeit(p_match uuid, p_user uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m public.rally_point_matches%ROWTYPE;
  me public.rally_point_ranked_starts%ROWTYPE;
  them public.rally_point_ranked_starts%ROWTYPE;
BEGIN
  SELECT * INTO m FROM public.rally_point_matches WHERE id = p_match FOR UPDATE;
  IF NOT FOUND THEN RETURN to_jsonb('unknown'::text); END IF;
  IF m.rated_at IS NOT NULL THEN RETURN m.rating_change; END IF;
  SELECT * INTO me FROM public.rally_point_ranked_starts WHERE match_id = p_match AND user_id = p_user FOR UPDATE;
  SELECT * INTO them FROM public.rally_point_ranked_starts WHERE match_id = p_match AND user_id <> p_user FOR UPDATE;
  IF me.user_id IS NULL OR them.user_id IS NULL OR me.team = them.team THEN RETURN to_jsonb('unknown'::text); END IF;
  IF me.created_at > now() - interval '60 seconds' THEN RETURN to_jsonb('early'::text); END IF;
  IF m.confirmed_at IS NOT NULL OR them.forfeit
     OR EXISTS (SELECT 1 FROM public.rally_point_reports WHERE match_id = p_match AND user_id = them.user_id) THEN
    UPDATE public.rally_point_ranked_starts SET forfeit = true WHERE match_id = p_match AND user_id = p_user;
    RETURN to_jsonb('disputed'::text);
  END IF;
  UPDATE public.rally_point_ranked_starts SET forfeit = true WHERE match_id = p_match AND user_id = p_user;
  RETURN public.rally_point_apply_rating(p_match, p_user, them.user_id);
END $$;

REVOKE ALL ON FUNCTION public.rally_point_apply_rating(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rally_point_rate(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rally_point_ranked_start(uuid, uuid, smallint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rally_point_forfeit(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rally_point_rate(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.rally_point_ranked_start(uuid, uuid, smallint) TO service_role;
GRANT EXECUTE ON FUNCTION public.rally_point_forfeit(uuid, uuid) TO service_role;

ALTER TABLE public.rally_point_ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rally_point_ranked_starts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rally_point_ratings, public.rally_point_ranked_starts FROM anon, authenticated;
DROP POLICY IF EXISTS rally_point_ratings_service_role ON public.rally_point_ratings;
CREATE POLICY rally_point_ratings_service_role ON public.rally_point_ratings FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS rally_point_ranked_starts_service_role ON public.rally_point_ranked_starts;
CREATE POLICY rally_point_ranked_starts_service_role ON public.rally_point_ranked_starts FOR ALL TO service_role USING (true) WITH CHECK (true);
