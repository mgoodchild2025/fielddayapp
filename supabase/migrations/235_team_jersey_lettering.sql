-- Team jerseys: the captain picks the lettering, and the print shop's file says
-- how big everything is. Shapes, not fonts, go to the shop, so any shop can print it.

ALTER TABLE public.jersey_products
  -- The styles this jersey offers (keys in lib/jersey-lettering.ts).
  ADD COLUMN IF NOT EXISTS lettering   text[] NOT NULL DEFAULT ARRAY['tall','slab','angular','slanted','chunky','stencil'],
  -- Inches: { backNumber, frontNumber, backName, chestLogo, centreLogo, smallPercent }; anything missing = the usual size.
  ADD COLUMN IF NOT EXISTS print_sizes jsonb  NOT NULL DEFAULT '{}'::jsonb,
  -- Printed on the spec sheet.
  ADD COLUMN IF NOT EXISTS print_notes text   CHECK (print_notes IS NULL OR char_length(print_notes) <= 500);

ALTER TABLE public.team_jersey_orders
  -- NULL = started before there was a choice: the jersey's first style.
  ADD COLUMN IF NOT EXISTS lettering text CHECK (lettering IS NULL OR char_length(lettering) <= 20);
