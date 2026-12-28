-- Team jerseys: outlines round the numbers, and a Varsity lettering style.

ALTER TABLE public.jersey_products
  -- 'none', 'gap' (a thin line in the print colour, shirt showing between), 'second' (an edge in another print colour).
  ADD COLUMN IF NOT EXISTS number_outlines     text[]  NOT NULL DEFAULT ARRAY['none','gap'],
  -- Added to each shirt with a second-colour outline.
  ADD COLUMN IF NOT EXISTS outline_extra_cents integer NOT NULL DEFAULT 0 CHECK (outline_extra_cents BETWEEN 0 AND 50000);
ALTER TABLE public.jersey_products
  ALTER COLUMN lettering SET DEFAULT ARRAY['varsity','tall','slab','angular','slanted','chunky','stencil'];
-- Offer Varsity (last, so no design under way changes) wherever every style was on offer.
UPDATE public.jersey_products SET lettering = lettering || ARRAY['varsity']
  WHERE lettering @> ARRAY['tall','slab','angular','slanted','chunky','stencil'] AND NOT ('varsity' = ANY (lettering));

ALTER TABLE public.team_jersey_orders
  -- NULL = none.
  ADD COLUMN IF NOT EXISTS number_outline text CHECK (number_outline IS NULL OR number_outline IN ('none','gap','second')),
  -- The second colour's name, from the jersey's print colours.
  ADD COLUMN IF NOT EXISTS outline_colour text CHECK (outline_colour IS NULL OR char_length(outline_colour) <= 30);
