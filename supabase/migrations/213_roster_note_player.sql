-- Roster plan entries can be linked to a player who has registered before
-- (picked from the type-ahead). The invite goes to their account email, which
-- captains never see in full; admins do.
ALTER TABLE public.roster_notes
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
