/**
 * What to do with shop orders still `pending` after their buyer went to
 * Stripe Checkout, from what Stripe says about the checkout session. Pure;
 * tested in shop-session-rules.test.ts. The I/O lives in shop-sessions.ts.
 *
 * - paid        → the money arrived (the webhook was missed or is late): mark the orders paid.
 * - release     → the session expired unpaid: delete the orders, put the stock back.
 * - expire      → the buyer backed out and the session is still open: close it at Stripe,
 *                 then release (only when the buyer asked: `buyerCancelled`).
 * - wait        → still open (someone may be paying right now) or settling: leave it.
 */
export type ShopSessionAction = 'paid' | 'release' | 'expire' | 'wait'

export function decideShopSession(
  session: { status: string | null; payment_status: string | null },
  buyerCancelled: boolean,
): ShopSessionAction {
  if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') return 'paid'
  if (session.status === 'expired') return 'release'
  // 'complete' but unpaid = an async method still settling: never release it.
  if (session.status === 'open' && buyerCancelled) return 'expire'
  return 'wait'
}

/**
 * A legacy order (from before orders kept their session id) belongs to the
 * session whose metadata lists it.
 */
export function sessionListsOrder(metadata: Record<string, string> | null | undefined, orderId: string): boolean {
  if (metadata?.paymentType !== 'shop') return false
  return (metadata.merchOrderIds ?? '').split(',').includes(orderId)
}

/** Orders pending this long after checkout are checked with Stripe (sessions expire at 30 min). */
export const ABANDONED_AFTER_MS = 45 * 60 * 1000
/** Older than this we stop asking Stripe about legacy orders (Stripe keeps sessions ~30 days). */
export const LEGACY_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000
/** Orders made before this didn't keep their session id (migration 221). */
export const LEGACY_BEFORE = '2026-12-08T00:00:00Z'
