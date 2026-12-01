-- Rally Point leaderboard (fielddayapp.ca/rally-point): top confirmed online records, shown as "Sam L.".
-- A player can take themselves off it (the game's "Show me on the leaderboard" switch).
ALTER TABLE public.rally_point_players ADD COLUMN IF NOT EXISTS hide_from_leaderboard boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS rally_point_records_rank_idx ON public.rally_point_records (wins DESC, losses ASC, matches DESC);
