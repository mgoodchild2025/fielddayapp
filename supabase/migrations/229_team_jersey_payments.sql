-- Team jersey orders, stage 2: the captain pays for the whole team at once.
-- The money lives on the order (one order, one payment), not in `payments`:
-- team fees there count once per team, and rows without a registration are
-- left out of every report.

ALTER TABLE public.jersey_products
  -- How to pay without a card (e-transfer address…). Blank = card only,
  -- unless the club can't take cards.
  ADD COLUMN IF NOT EXISTS pay_instructions text
    CHECK (pay_instructions IS NULL OR char_length(pay_instructions) <= 1000);

ALTER TABLE public.team_jersey_orders
  -- What the captain owes, tax included, frozen when the order goes in.
  ADD COLUMN IF NOT EXISTS due_cents                integer CHECK (due_cents IS NULL OR due_cents >= 0),
  ADD COLUMN IF NOT EXISTS due_tax_cents            integer NOT NULL DEFAULT 0 CHECK (due_tax_cents >= 0),
  ADD COLUMN IF NOT EXISTS paid_cents               integer CHECK (paid_cents IS NULL OR paid_cents >= 0),
  ADD COLUMN IF NOT EXISTS paid_at                  timestamptz,
  ADD COLUMN IF NOT EXISTS pay_method               text
    CHECK (pay_method IS NULL OR pay_method IN ('card','etransfer','cash','cheque','other')),
  ADD COLUMN IF NOT EXISTS refunded_cents           integer NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0),
  ADD COLUMN IF NOT EXISTS refunded_at              timestamptz,
  ADD COLUMN IF NOT EXISTS stripe_session_id        text,
  ADD COLUMN IF NOT EXISTS stripe_payment_intent_id text;

-- 'checkout': the captain is paying by card. The shirts are locked, and the
-- order opens again if they back out.
ALTER TABLE public.team_jersey_orders DROP CONSTRAINT IF EXISTS team_jersey_orders_status_check;
ALTER TABLE public.team_jersey_orders ADD CONSTRAINT team_jersey_orders_status_check
  CHECK (status IN ('collecting','checkout','submitted','ordered','ready','delivered','cancelled'));

ALTER TABLE public.team_jersey_orders DROP CONSTRAINT IF EXISTS team_jersey_orders_refund_check;
ALTER TABLE public.team_jersey_orders ADD CONSTRAINT team_jersey_orders_refund_check
  CHECK (refunded_cents <= COALESCE(paid_cents, 0));

-- Card checkouts still to settle with Stripe (the reminders cron).
CREATE INDEX IF NOT EXISTS team_jersey_orders_open_checkout_idx
  ON public.team_jersey_orders (organization_id) WHERE stripe_session_id IS NOT NULL AND paid_at IS NULL;
