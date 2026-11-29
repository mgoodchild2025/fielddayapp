-- Free-play players (staff, admins, comped players): their own registrations
-- cost nothing in this org. Team fees are unaffected (the team pays).
-- Service role only: no policies, so the public key can't read or write it.
CREATE TABLE IF NOT EXISTS public.org_free_players (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  note            text CHECK (note IS NULL OR char_length(note) <= 200),
  created_by      uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);

ALTER TABLE public.org_free_players ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.org_free_players FROM anon, authenticated;
