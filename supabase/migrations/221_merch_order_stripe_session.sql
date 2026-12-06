-- The Stripe Checkout session a shop order was sent to. Lets the app settle
-- orders whose buyer backed out of Stripe (close the session, put the stock
-- back) and lets a sweep check old pending orders with Stripe, instead of
-- relying only on the checkout.session.expired webhook.
ALTER TABLE public.merchandise_orders
  ADD COLUMN IF NOT EXISTS stripe_session_id text;

CREATE INDEX IF NOT EXISTS merchandise_orders_pending_session_idx
  ON public.merchandise_orders (organization_id, user_id)
  WHERE status = 'pending' AND stripe_session_id IS NOT NULL;
