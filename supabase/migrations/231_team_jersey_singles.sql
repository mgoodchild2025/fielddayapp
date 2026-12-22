-- Team jerseys: a player can order and pay for their own shirt in the team's design.
-- A single is an order row of its own (one shirt), so payment, refunds and
-- reports work as they do for a team order. `created_by` is the buyer.

ALTER TABLE public.jersey_products
  -- Price of a shirt ordered on its own. NULL = singles aren't offered.
  ADD COLUMN IF NOT EXISTS single_price_cents integer
    CHECK (single_price_cents IS NULL OR single_price_cents BETWEEN 0 AND 100000);

ALTER TABLE public.team_jersey_orders
  ADD COLUMN IF NOT EXISTS is_single  boolean NOT NULL DEFAULT false,
  -- Kept, so the order outlives a deleted account.
  ADD COLUMN IF NOT EXISTS buyer_name text,
  -- 'players': the captain only sets the design, and everyone orders their own.
  ADD COLUMN IF NOT EXISTS pay_mode   text NOT NULL DEFAULT 'captain'
    CHECK (pay_mode IN ('captain','players'));

-- 'open': the design is set and players are ordering their own.
ALTER TABLE public.team_jersey_orders DROP CONSTRAINT IF EXISTS team_jersey_orders_status_check;
ALTER TABLE public.team_jersey_orders ADD CONSTRAINT team_jersey_orders_status_check
  CHECK (status IN ('collecting','open','checkout','submitted','ordered','ready','delivered','cancelled'));

-- Still one live team order per team; singles don't count towards it.
CREATE UNIQUE INDEX IF NOT EXISTS team_jersey_orders_team_uq
  ON public.team_jersey_orders (team_id) WHERE status <> 'cancelled' AND NOT is_single;
DROP INDEX IF EXISTS public.team_jersey_orders_live_uq;

-- One unfinished single per player and team: a double tap can't start two.
CREATE UNIQUE INDEX IF NOT EXISTS team_jersey_orders_single_draft_uq
  ON public.team_jersey_orders (team_id, created_by)
  WHERE is_single AND paid_at IS NULL AND status IN ('collecting','checkout');
