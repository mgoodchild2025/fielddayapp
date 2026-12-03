-- Rally Point (fielddayapp.ca/rally-point): Learn to play and Practice follow the account to any device.
--   tutorial_done_at — when the player finished Learn to play
--   practice         — best streaks in Practice, {"pass:normal": 12, …} (skill:level → whole number), checked by lib/rally-point.ts
ALTER TABLE public.rally_point_players ADD COLUMN IF NOT EXISTS tutorial_done_at timestamptz;
ALTER TABLE public.rally_point_players ADD COLUMN IF NOT EXISTS practice jsonb;
