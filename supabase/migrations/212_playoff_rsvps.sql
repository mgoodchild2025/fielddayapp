-- In/Out on playoff matches. Bracket matches aren't games rows, so an RSVP
-- now points at EITHER a game OR a bracket match (exactly one). Deleting a
-- bracket match (regenerate / re-seed) removes its RSVPs.
ALTER TABLE public.game_rsvps ALTER COLUMN game_id DROP NOT NULL;

ALTER TABLE public.game_rsvps
  ADD COLUMN IF NOT EXISTS bracket_match_id uuid REFERENCES public.bracket_matches(id) ON DELETE CASCADE;

ALTER TABLE public.game_rsvps DROP CONSTRAINT IF EXISTS game_rsvps_one_target;
ALTER TABLE public.game_rsvps
  ADD CONSTRAINT game_rsvps_one_target CHECK (num_nonnulls(game_id, bracket_match_id) = 1);

-- One answer per player per match (NULLs are distinct, so game rows are unaffected).
ALTER TABLE public.game_rsvps DROP CONSTRAINT IF EXISTS game_rsvps_bracket_match_user_key;
ALTER TABLE public.game_rsvps
  ADD CONSTRAINT game_rsvps_bracket_match_user_key UNIQUE (bracket_match_id, user_id);

CREATE INDEX IF NOT EXISTS game_rsvps_bracket_match_idx
  ON public.game_rsvps (bracket_match_id) WHERE bracket_match_id IS NOT NULL;
