-- KABOOM ranked seasons (on top of 223): ranked play runs in monthly seasons (UTC calendar months, 'YYYY-MM').
-- A player's row rolls over the first time it's touched in a new month (rally_point_season_roll): the finished
-- season goes into `history` ({ s, rating, peak, wins, losses }), the rating moves halfway back to 1000 (a soft reset,
-- so a strong player starts the new season high but not at the top), and the season's own record starts again.
-- `peak` stays the all-time best (what the ranked gear unlocks from); `season_peak` is this season's.

ALTER TABLE public.rally_point_ratings ADD COLUMN IF NOT EXISTS season text NOT NULL DEFAULT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM');
ALTER TABLE public.rally_point_ratings ADD COLUMN IF NOT EXISTS season_wins integer NOT NULL DEFAULT 0;
ALTER TABLE public.rally_point_ratings ADD COLUMN IF NOT EXISTS season_losses integer NOT NULL DEFAULT 0;
ALTER TABLE public.rally_point_ratings ADD COLUMN IF NOT EXISTS season_peak integer NOT NULL DEFAULT 1000;
ALTER TABLE public.rally_point_ratings ADD COLUMN IF NOT EXISTS history jsonb NOT NULL DEFAULT '[]'::jsonb;
-- (rows from 223: their wins and losses so far were all this season)
UPDATE public.rally_point_ratings SET season_wins = wins, season_losses = losses, season_peak = greatest(rating, 1000) WHERE season_wins = 0 AND season_losses = 0 AND wins + losses > 0;
CREATE INDEX IF NOT EXISTS rally_point_ratings_season_idx ON public.rally_point_ratings (season, rating DESC);

-- Roll one player's row into the current season if it's from an earlier one. Creates the row if missing. Returns it.
CREATE OR REPLACE FUNCTION public.rally_point_season_roll(p_user uuid)
RETURNS public.rally_point_ratings LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cur text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM');
  r public.rally_point_ratings%ROWTYPE;
  nr integer;
BEGIN
  INSERT INTO public.rally_point_ratings (user_id, season) VALUES (p_user, cur) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO r FROM public.rally_point_ratings WHERE user_id = p_user FOR UPDATE;
  IF r.season = cur THEN RETURN r; END IF;
  nr := round(1000 + (r.rating - 1000) * 0.5);
  UPDATE public.rally_point_ratings SET
    history = CASE WHEN r.season_wins + r.season_losses > 0
      THEN (r.history || jsonb_build_array(jsonb_build_object('s', r.season, 'rating', r.rating, 'peak', r.season_peak, 'wins', r.season_wins, 'losses', r.season_losses)))
      ELSE r.history END,
    rating = nr, season = cur, season_wins = 0, season_losses = 0, season_peak = nr, updated_at = now()
  WHERE user_id = p_user RETURNING * INTO r;
  RETURN r;
END $$;

-- 223's rating move, now rolling both players into the current season first and keeping the season's record too.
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
  -- (always lock in user-id order, so two matches between the same players can't deadlock)
  IF p_winner::text < p_loser::text THEN w := public.rally_point_season_roll(p_winner); l := public.rally_point_season_roll(p_loser);
  ELSE l := public.rally_point_season_roll(p_loser); w := public.rally_point_season_roll(p_winner); END IF;
  e := 1.0 / (1.0 + power(10.0, (l.rating - w.rating) / 400.0));
  dw := greatest(1, round(CASE WHEN w.wins + w.losses < 10 THEN 40 ELSE 24 END * (1.0 - e)));
  dl := greatest(1, round(CASE WHEN l.wins + l.losses < 10 THEN 40 ELSE 24 END * (1.0 - e)));
  UPDATE public.rally_point_ratings SET rating = rating + dw, wins = wins + 1, season_wins = season_wins + 1,
    peak = greatest(peak, rating + dw), season_peak = greatest(season_peak, rating + dw), updated_at = now() WHERE user_id = p_winner;
  UPDATE public.rally_point_ratings SET rating = greatest(100, rating - dl), losses = losses + 1, season_losses = season_losses + 1, updated_at = now() WHERE user_id = p_loser;
  ch := jsonb_build_object(p_winner::text, dw, p_loser::text, -dl);
  UPDATE public.rally_point_matches SET rated_at = now(), rated_pair = pair, rating_change = ch WHERE id = p_match;
  RETURN ch;
END $$;

REVOKE ALL ON FUNCTION public.rally_point_season_roll(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rally_point_season_roll(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.rally_point_apply_rating(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
