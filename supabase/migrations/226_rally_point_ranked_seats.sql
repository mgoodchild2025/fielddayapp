-- KABOOM ranked: only the two players who started a ranked match can file for it (security review, Dec 2026).
-- A match id travels in the room's snapshots, so anyone who learned it could post a third "start", a report, or a
-- forfeit claim and take the result (rally_point_forfeit picked "the other start" with no check there were only two).
-- Now: a ranked match takes one start per team and no more; a report for a match with starts must come from one of
-- them, on their own team; the forfeit needs exactly those two.

CREATE OR REPLACE FUNCTION public.rally_point_ranked_start(p_match uuid, p_user uuid, p_team smallint)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.rally_point_matches%ROWTYPE;
BEGIN
  INSERT INTO public.rally_point_matches (id, mode) VALUES (p_match, '1v1') ON CONFLICT (id) DO NOTHING;
  SELECT * INTO m FROM public.rally_point_matches WHERE id = p_match FOR UPDATE; -- (one start at a time per match)
  IF m.mode <> '1v1' OR m.created_at < now() - interval '6 hours' THEN RETURN 'mismatch'; END IF;
  IF EXISTS (SELECT 1 FROM public.rally_point_ranked_starts WHERE match_id = p_match AND user_id = p_user) THEN RETURN 'ok'; END IF;
  IF EXISTS (SELECT 1 FROM public.rally_point_ranked_starts WHERE match_id = p_match AND team = p_team) THEN RETURN 'full'; END IF;
  INSERT INTO public.rally_point_ranked_starts (match_id, user_id, team) VALUES (p_match, p_user, p_team);
  RETURN 'ok';
END $$;

-- The forfeit: exactly two starts, one per team, and the caller is one of them.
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
  IF (SELECT count(*) FROM public.rally_point_ranked_starts WHERE match_id = p_match) <> 2 THEN RETURN to_jsonb('unknown'::text); END IF;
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

-- Rating: the two agreeing reports must be the two starts, each on the team they started on.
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
  IF NOT EXISTS (SELECT 1 FROM public.rally_point_ranked_starts WHERE match_id = p_match AND user_id = a.user_id AND team = 0)
     OR NOT EXISTS (SELECT 1 FROM public.rally_point_ranked_starts WHERE match_id = p_match AND user_id = b.user_id AND team = 1) THEN
    RETURN NULL;
  END IF;
  f := m.final;
  IF (f->>0)::int <> (f->>1)::int THEN a_won := (f->>0)::int > (f->>1)::int; ELSE a_won := (f->>2)::int > (f->>3)::int; END IF;
  IF a_won THEN RETURN public.rally_point_apply_rating(p_match, a.user_id, b.user_id); END IF;
  RETURN public.rally_point_apply_rating(p_match, b.user_id, a.user_id);
END $$;

-- A report for a match that has ranked starts must come from one of them, on their team ('mismatch' otherwise), so a
-- stranger who learned the id can't confirm the result against the real player.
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
  IF EXISTS (SELECT 1 FROM public.rally_point_ranked_starts WHERE match_id = p_match)
     AND NOT EXISTS (SELECT 1 FROM public.rally_point_ranked_starts WHERE match_id = p_match AND user_id = p_user AND team = p_team) THEN
    RETURN 'mismatch';
  END IF;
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

REVOKE ALL ON FUNCTION public.rally_point_ranked_start(uuid, uuid, smallint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rally_point_forfeit(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rally_point_rate(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rally_point_report(uuid, text, uuid, smallint, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rally_point_ranked_start(uuid, uuid, smallint) TO service_role;
GRANT EXECUTE ON FUNCTION public.rally_point_forfeit(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.rally_point_rate(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.rally_point_report(uuid, text, uuid, smallint, jsonb, jsonb) TO service_role;
