-- KABOOM Volleyball (code name Rally Point) play counts — anonymous, like the
-- Scoreboard's (migration 196).
--
-- Most people play without signing in, so this counts DEVICES, never people:
-- `device_id` is a random value the game keeps in the browser's own
-- localStorage. No user id, no IP, no user-agent string — a coarse platform
-- bucket, whether this browser was signed in to Fieldday that day, and counters.
--
-- One row per device per day: each open of the game and each match bumps a
-- counter instead of adding rows. Written only through rally_point_log() by the
-- service role (app/api/rally-point/stat).

CREATE TABLE IF NOT EXISTS public.rally_point_play_logs (
  device_id       text        NOT NULL,
  day             date        NOT NULL,
  platform        text        NOT NULL DEFAULT 'other',  -- ios | android | desktop | other
  standalone      boolean     NOT NULL DEFAULT false,    -- opened from a home-screen icon at least once that day
  signed_in       boolean     NOT NULL DEFAULT false,    -- signed in to Fieldday at least once that day
  launches        int         NOT NULL DEFAULT 0,        -- times the game was opened
  matches         int         NOT NULL DEFAULT 0,        -- matches against the computer (friendlies, tournament, season)
  online_matches  int         NOT NULL DEFAULT 0,        -- online matches (with friends or Find a match)
  practice        int         NOT NULL DEFAULT 0,        -- Learn to play / Practice drills started
  beach_matches   int         NOT NULL DEFAULT 0,        -- of all matches, how many on the sand
  first_seen_at   timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, day)
);

CREATE INDEX IF NOT EXISTS rally_point_play_logs_day_idx ON public.rally_point_play_logs (day DESC);

-- Service-role only: RLS on, no policies.
ALTER TABLE public.rally_point_play_logs ENABLE ROW LEVEL SECURITY;

-- One event, added atomically. Counters are capped per device per day so a
-- stuck loop or a spammer can't inflate a day.
CREATE OR REPLACE FUNCTION public.rally_point_log(
  p_device text, p_day date, p_platform text, p_standalone boolean, p_signed_in boolean,
  p_event text, p_beach boolean
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  l int := CASE WHEN p_event = 'launch' THEN 1 ELSE 0 END;
  m int := CASE WHEN p_event = 'match' THEN 1 ELSE 0 END;
  o int := CASE WHEN p_event = 'online' THEN 1 ELSE 0 END;
  pr int := CASE WHEN p_event = 'practice' THEN 1 ELSE 0 END;
  b int := CASE WHEN p_beach AND p_event IN ('match', 'online') THEN 1 ELSE 0 END;
BEGIN
  IF p_device !~ '^[0-9a-f]{24}$' OR p_event NOT IN ('launch', 'match', 'online', 'practice') THEN RETURN; END IF;
  INSERT INTO public.rally_point_play_logs AS r
    (device_id, day, platform, standalone, signed_in, launches, matches, online_matches, practice, beach_matches)
  VALUES (p_device, p_day,
    CASE WHEN p_platform IN ('ios', 'android', 'desktop') THEN p_platform ELSE 'other' END,
    coalesce(p_standalone, false), coalesce(p_signed_in, false), l, m, o, pr, b)
  ON CONFLICT (device_id, day) DO UPDATE SET
    standalone     = r.standalone OR excluded.standalone,
    signed_in      = r.signed_in OR excluded.signed_in,
    launches       = least(r.launches + l, 100),
    matches        = least(r.matches + m, 200),
    online_matches = least(r.online_matches + o, 200),
    practice       = least(r.practice + pr, 200),
    beach_matches  = least(r.beach_matches + b, 200),
    updated_at     = now();
END;
$$;

REVOKE ALL ON FUNCTION public.rally_point_log(text, date, text, boolean, boolean, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rally_point_log(text, date, text, boolean, boolean, text, boolean) TO service_role;
