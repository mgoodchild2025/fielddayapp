-- KABOOM Volleyball free flight (fielddayapp.ca/rally-point): each signed-in player's best ring-course time per venue,
-- with the run itself (the "ghost": positions every ~0.12 s and each ring's split) so others can race it.
-- Written and read only by the app's service role (/api/rally-point/flight); the browser never touches it.

CREATE TABLE IF NOT EXISTS public.rally_point_flight_times (
  user_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  venue      text NOT NULL CHECK (venue IN ('arena', 'beach', 'sar', 'orb')),
  ms         integer NOT NULL CHECK (ms > 0),
  ghost      jsonb NOT NULL,            -- { dt, s: [x, y, z, yaw, …], sp: [split seconds per ring] }
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, venue)
);
CREATE INDEX IF NOT EXISTS rally_point_flight_times_board_idx ON public.rally_point_flight_times (venue, ms);

ALTER TABLE public.rally_point_flight_times ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rally_point_flight_times FROM anon, authenticated;
GRANT ALL ON public.rally_point_flight_times TO service_role;
