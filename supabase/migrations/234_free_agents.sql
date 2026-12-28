-- Free agents in per-team events.
--
-- leagues.free_agent_price_cents: what a free agent pays themselves, on top of
-- the team's fee (null = the event doesn't take free agents).
-- registrations.free_agent: this registrant pays that fee; teammates still owe
-- nothing.
ALTER TABLE public.leagues
  ADD COLUMN IF NOT EXISTS free_agent_price_cents integer
  CHECK (free_agent_price_cents IS NULL OR free_agent_price_cents >= 0);

ALTER TABLE public.registrations
  ADD COLUMN IF NOT EXISTS free_agent boolean NOT NULL DEFAULT false;
