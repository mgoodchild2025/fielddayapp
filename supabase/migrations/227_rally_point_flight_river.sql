-- KABOOM free flight: the River Court gets its own leaderboard (it has had its own ring course since #824).
-- The venue CHECK from migration 225 listed only arena, beach, sar and orb.

ALTER TABLE public.rally_point_flight_times DROP CONSTRAINT IF EXISTS rally_point_flight_times_venue_check;
ALTER TABLE public.rally_point_flight_times
  ADD CONSTRAINT rally_point_flight_times_venue_check CHECK (venue IN ('arena', 'beach', 'sar', 'orb', 'river'));
