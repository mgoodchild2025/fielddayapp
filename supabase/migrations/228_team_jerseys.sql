-- Team jersey orders (stage 1: collect, preview, export).
-- An admin sets up a jersey (colours, sizes, print spots, price); a team's
-- captain starts ONE order for the team; each shirt is a line with the name,
-- number and size to print. Submitting locks the lines and freezes the terms
-- (quote), so nothing changes after it goes to the supplier. Not a merch
-- order: those are one stocked item for one person, with nowhere for a design.
-- The app reads and writes these with the service role only.

CREATE TABLE IF NOT EXISTS public.jersey_products (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid        NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name               text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  description        text        CHECK (description IS NULL OR char_length(description) <= 1000),
  size_chart_url     text,
  price_cents        integer     NOT NULL CHECK (price_cents >= 0),
  -- [{ "name": "Royal", "hex": "#1d4ed8" }]
  colours            jsonb       NOT NULL DEFAULT '[]'::jsonb,
  print_colours      jsonb       NOT NULL DEFAULT '[]'::jsonb,
  -- [{ "label": "Women's M", "extraCents": 0 }]
  sizes              jsonb       NOT NULL DEFAULT '[]'::jsonb,
  logo_spots         text[]      NOT NULL DEFAULT ARRAY['left_chest','centre_chest'],
  has_front_number   boolean     NOT NULL DEFAULT false,
  has_back_name      boolean     NOT NULL DEFAULT true,
  has_back_number    boolean     NOT NULL DEFAULT true,
  min_quantity       integer     NOT NULL DEFAULT 1 CHECK (min_quantity BETWEEN 1 AND 500),
  order_deadline     date,
  -- NULL = every event.
  league_ids         uuid[],
  is_active          boolean     NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jersey_products_org_idx ON public.jersey_products (organization_id);

CREATE TABLE IF NOT EXISTS public.team_jersey_orders (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid        NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- No cascade: a jersey with orders is archived, never deleted.
  product_id         uuid        NOT NULL REFERENCES public.jersey_products(id),
  -- Names are kept, so an order outlives a deleted team or event.
  team_id            uuid        REFERENCES public.teams(id) ON DELETE SET NULL,
  team_name          text        NOT NULL,
  event_name         text,
  status             text        NOT NULL DEFAULT 'collecting'
                       CHECK (status IN ('collecting','submitted','ordered','ready','delivered','cancelled')),
  colour             text        NOT NULL,
  print_colour       text        NOT NULL,
  logo_spot          text        CHECK (logo_spot IS NULL OR logo_spot IN ('left_chest','centre_chest')),
  -- The logo as uploaded (private, for the printer) and a PNG of it to draw.
  logo_path          text,
  logo_file_name     text,
  logo_type          text,
  logo_width         integer,
  logo_height        integer,
  logo_has_background boolean,
  logo_preview_path  text,
  notes              text        CHECK (notes IS NULL OR char_length(notes) <= 1000),
  -- The jersey's terms and the total, frozen when the order is submitted.
  quote              jsonb,
  asked_at           timestamptz,
  submitted_at       timestamptz,
  submitted_by       uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  reopened_at        timestamptz,
  created_by         uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS team_jersey_orders_org_idx ON public.team_jersey_orders (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS team_jersey_orders_product_idx ON public.team_jersey_orders (product_id);
-- One live order per team: a double tap can't start two.
CREATE UNIQUE INDEX IF NOT EXISTS team_jersey_orders_live_uq
  ON public.team_jersey_orders (team_id) WHERE status <> 'cancelled';

CREATE TABLE IF NOT EXISTS public.team_jersey_lines (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    uuid        NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  order_id           uuid        NOT NULL REFERENCES public.team_jersey_orders(id) ON DELETE CASCADE,
  -- NULL = a spare, or someone not on the roster.
  user_id            uuid        REFERENCES public.profiles(id) ON DELETE SET NULL,
  label              text        NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  print_name         text        CHECK (print_name IS NULL OR char_length(print_name) <= 14),
  number             text        CHECK (number IS NULL OR number ~ '^[0-9]{1,2}$'),
  size               text,
  confirmed_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS team_jersey_lines_order_idx ON public.team_jersey_lines (order_id);
CREATE INDEX IF NOT EXISTS team_jersey_lines_user_idx ON public.team_jersey_lines (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS team_jersey_lines_player_uq
  ON public.team_jersey_lines (order_id, user_id) WHERE user_id IS NOT NULL;

-- A submitted order's shirts can't change, even for a save that was already on
-- its way. FOR SHARE waits for a submit in progress. Only what gets printed is
-- guarded: deleting an account (user_id → NULL) must still work.
CREATE OR REPLACE FUNCTION public.team_jersey_lines_locked()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE s text;
BEGIN
  SELECT status INTO s FROM public.team_jersey_orders WHERE id = NEW.order_id FOR SHARE;
  IF s IS DISTINCT FROM 'collecting' THEN
    RAISE EXCEPTION 'jersey order is locked';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.team_jersey_lines_locked() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS team_jersey_lines_locked ON public.team_jersey_lines;
CREATE TRIGGER team_jersey_lines_locked
  BEFORE INSERT OR UPDATE OF print_name, number, size, label ON public.team_jersey_lines
  FOR EACH ROW EXECUTE FUNCTION public.team_jersey_lines_locked();

ALTER TABLE public.jersey_products    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_jersey_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_jersey_lines  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_all_jersey_products" ON public.jersey_products;
CREATE POLICY "service_role_all_jersey_products" ON public.jersey_products
  FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "service_role_all_team_jersey_orders" ON public.team_jersey_orders;
CREATE POLICY "service_role_all_team_jersey_orders" ON public.team_jersey_orders
  FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "service_role_all_team_jersey_lines" ON public.team_jersey_lines;
CREATE POLICY "service_role_all_team_jersey_lines" ON public.team_jersey_lines
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Private: only the app reads it, after checking who's asking. SVGs are kept
-- as octet-stream so a browser never opens one as a page.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('jersey-logos', 'jersey-logos', false, 10485760,
        ARRAY['image/png','image/jpeg','image/webp','application/pdf','application/octet-stream'])
ON CONFLICT (id) DO NOTHING;
