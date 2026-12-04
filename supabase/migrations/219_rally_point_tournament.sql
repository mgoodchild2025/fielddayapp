-- Rally Point (fielddayapp.ca/rally-point): the tournament and its cups follow the account to any device.
--   tour — the tournament in progress (teams, results, stage), checked by lib/rally-point.ts#cleanTour
--   cups — tournaments won (up to six banners), checked by lib/rally-point.ts#cleanCups
ALTER TABLE public.rally_point_players ADD COLUMN IF NOT EXISTS tour jsonb;
ALTER TABLE public.rally_point_players ADD COLUMN IF NOT EXISTS cups jsonb;
