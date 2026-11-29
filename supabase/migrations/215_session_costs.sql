-- Session costs: a rate an event pays per session it actually runs (court
-- rental by the hour, a referee per session…). The cost of a session counts
-- once it has happened and wasn't cancelled; a month becomes a real expense
-- (an event_expenses row) when the admin marks it paid.
CREATE TABLE IF NOT EXISTS public.event_session_costs (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid        NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  league_id       uuid        NOT NULL REFERENCES public.leagues(id) ON DELETE CASCADE,
  category        text        NOT NULL DEFAULT 'rental'
                    CHECK (category IN ('rental','referee','insurance','prizes','equipment','staff','marketing','other')),
  description     text        NOT NULL CHECK (char_length(description) BETWEEN 1 AND 120),
  vendor          text        CHECK (vendor IS NULL OR char_length(vendor) <= 120),
  rate_cents      integer     NOT NULL CHECK (rate_cents >= 0),
  rate_unit       text        NOT NULL DEFAULT 'hour' CHECK (rate_unit IN ('hour','session')),
  created_by      uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS event_session_costs_league_idx ON public.event_session_costs (league_id);

ALTER TABLE public.event_session_costs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "service_role_all_event_session_costs" ON public.event_session_costs;
CREATE POLICY "service_role_all_event_session_costs" ON public.event_session_costs
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- A paid month is an ordinary expense, linked back to its session cost.
ALTER TABLE public.event_expenses
  ADD COLUMN IF NOT EXISTS session_cost_id uuid REFERENCES public.event_session_costs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cost_month text CHECK (cost_month IS NULL OR cost_month ~ '^[0-9]{4}-[0-9]{2}$');

CREATE UNIQUE INDEX IF NOT EXISTS event_expenses_session_cost_month_uq
  ON public.event_expenses (session_cost_id, cost_month)
  WHERE session_cost_id IS NOT NULL AND cost_month IS NOT NULL;
