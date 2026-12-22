-- Team jersey orders: a player can say they don't want a shirt.
-- The row stays (their answer, and their details if they change their mind),
-- but it isn't printed, counted or charged.
ALTER TABLE public.team_jersey_lines
  ADD COLUMN IF NOT EXISTS declined_at timestamptz;

-- Opting in or out changes what gets printed, so a submitted order refuses it too.
DROP TRIGGER IF EXISTS team_jersey_lines_locked ON public.team_jersey_lines;
CREATE TRIGGER team_jersey_lines_locked
  BEFORE INSERT OR UPDATE OF print_name, number, size, label, declined_at ON public.team_jersey_lines
  FOR EACH ROW EXECUTE FUNCTION public.team_jersey_lines_locked();
