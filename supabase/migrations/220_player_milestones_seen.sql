-- Milestones a player has already been congratulated on, per org. The
-- milestones themselves stay derived (lib/milestones.ts); only "has this one
-- been celebrated" is stored, so signing out and back in, another phone, or a
-- browser that dropped its storage doesn't celebrate the same milestone again.
-- Written and read only by the app's service role.
CREATE TABLE IF NOT EXISTS public.player_milestones_seen (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  milestone_id    text NOT NULL CHECK (milestone_id ~ '^(events|games|sessions|teammates|years):[0-9]{1,5}$'),
  seen_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id, milestone_id)
);

ALTER TABLE public.player_milestones_seen ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.player_milestones_seen FROM anon, authenticated;
DROP POLICY IF EXISTS player_milestones_seen_service_role ON public.player_milestones_seen;
CREATE POLICY player_milestones_seen_service_role ON public.player_milestones_seen
  FOR ALL TO service_role USING (true) WITH CHECK (true);
