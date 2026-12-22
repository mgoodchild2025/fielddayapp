/**
 * Card payments for team jersey orders, settled from what Stripe says about
 * the checkout session. Four things call this: the webhook, the captain coming
 * back from Stripe, an action that needs the checkout closed first, and the
 * reminders cron. All of them may run at once, so every write is conditional
 * on the order still being unpaid. Plain module: callers establish who is asking.
 */
import type Stripe from 'stripe'
import { createNotifications } from '@/lib/notify'
import { orgStripe } from '@/lib/payments/shop-sessions'
import { decideShopSession } from '@/lib/payments/shop-session-rules'
import { orderName } from '@/lib/jersey'
import type { createServiceRoleClient } from '@/lib/supabase/service'
import { formatDollars } from '@/lib/money'

type Db = ReturnType<typeof createServiceRoleClient>

/** The club's Stripe, when it has one. */
export async function stripeForOrg(db: Db, orgId: string): Promise<Stripe | null> {
  const { data } = await db.from('org_payment_settings').select('stripe_secret_key').eq('organization_id', orgId).maybeSingle()
  return data?.stripe_secret_key ? orgStripe(data.stripe_secret_key) : null
}

export async function notifyJerseyAdmins(db: Db, orgId: string, orderId: string, title: string, body: string, exceptUserId?: string | null) {
  const { data: admins } = await db.from('org_members').select('user_id')
    .eq('organization_id', orgId).eq('role', 'org_admin').eq('status', 'active')
  await createNotifications((admins ?? []).flatMap((m) => (m.user_id && m.user_id !== exceptUserId ? [{
    organization_id: orgId, user_id: m.user_id, type: 'jersey_order', title, body,
    data: { href: `/admin/shop/jerseys/${orderId}`, link_label: 'Open the order' },
  }] : [])))
}

/** A paid session: record the money once, and send the order in if it was waiting on it. */
export async function recordJerseyPaid(db: Db, orgId: string, orderId: string, session: Stripe.Checkout.Session): Promise<void> {
  const intent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id ?? null
  const amount = session.amount_total ?? 0
  // A few tries: the order can change (an admin moving it on) between the read and the write.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: row, error: readError } = await db.from('team_jersey_orders')
      .select('team_name, is_single, buyer_name, status, paid_at, stripe_payment_intent_id, stripe_session_id, submitted_by').eq('id', orderId).eq('organization_id', orgId).maybeSingle()
    if (readError) throw new Error(readError.message)
    if (!row) return
    if (row.paid_at) {
      if (row.stripe_payment_intent_id === intent && row.stripe_session_id === session.id) return // already recorded
      console.error(`[jerseys] order ${orderId} was already paid; session ${session.id} paid it again`)
      await notifyJerseyAdmins(db, orgId, orderId, `⚠️ ${orderName(row)} paid for their ${row.is_single ? 'jersey' : 'jerseys'} twice`, `Refund the extra ${formatDollars(amount)} card payment in Stripe.`)
      return
    }
    const now = new Date().toISOString()
    const { data: done, error } = await db.from('team_jersey_orders').update({
      paid_cents: amount, paid_at: now, pay_method: 'card', stripe_payment_intent_id: intent, stripe_session_id: session.id,
      ...(row.status === 'checkout' && { status: 'submitted', submitted_at: now }),
    }).eq('id', orderId).eq('organization_id', orgId).eq('status', row.status).is('paid_at', null).select('id')
    if (error) throw new Error(error.message)
    if (done?.length) {
      await notifyJerseyAdmins(db, orgId, orderId, `👕 ${orderName(row)} paid for their ${row.is_single ? 'jersey' : 'jerseys'}`, `${formatDollars(amount)} by card. The order is ready to send to the supplier.`, row.submitted_by)
      return
    }
  }
  throw new Error(`couldn't record the payment for jersey order ${orderId}`)
}

/** The session is over and unpaid: an order waiting on it opens again; one already in stays in, still unpaid. */
export async function releaseJerseyCheckout(db: Db, orgId: string, orderId: string, sessionId: string): Promise<void> {
  await db.from('team_jersey_orders').update({
    status: 'collecting', quote: null, due_cents: null, due_tax_cents: 0, submitted_at: null, submitted_by: null, stripe_session_id: null,
  }).eq('id', orderId).eq('organization_id', orgId).eq('stripe_session_id', sessionId).eq('status', 'checkout').is('paid_at', null)
  await db.from('team_jersey_orders').update({ stripe_session_id: null })
    .eq('id', orderId).eq('organization_id', orgId).eq('stripe_session_id', sessionId).is('paid_at', null)
}

/**
 * Ask Stripe and act on it. `close` = nobody should pay this session any more
 * (backed out, or an admin is changing the order): it's expired at Stripe first,
 * so it can't be paid afterwards. Throws when Stripe can't be reached.
 */
export async function settleJerseyCheckout(
  db: Db, orgId: string, orderId: string, sessionId: string, stripe: Stripe, close: boolean,
): Promise<'paid' | 'released' | 'waiting'> {
  let session = await stripe.checkout.sessions.retrieve(sessionId)
  let action = decideShopSession(session, close)
  if (action === 'expire') {
    try {
      session = await stripe.checkout.sessions.expire(sessionId)
    } catch {
      // Paid or expired in the meantime: ask again.
      session = await stripe.checkout.sessions.retrieve(sessionId)
    }
    action = decideShopSession(session, false)
  }
  if (action === 'paid') { await recordJerseyPaid(db, orgId, orderId, session); return 'paid' }
  if (action === 'release') { await releaseJerseyCheckout(db, orgId, orderId, sessionId); return 'released' }
  return 'waiting'
}

/**
 * Someone opened the team's page with a checkout of theirs still unsettled:
 * the team's order (for whoever runs it) or their own shirt. `cancelledId` =
 * the order whose card page they backed out of. Never throws: with Stripe
 * unreachable the page shows the order still waiting, and the cron settles it.
 */
export async function settleTeamCheckouts(db: Db, orgId: string, teamId: string, who: { userId: string; isManager: boolean }, cancelledId: string | null): Promise<void> {
  try {
    const { data } = await db.from('team_jersey_orders').select('id, stripe_session_id, is_single, created_by')
      .eq('team_id', teamId).eq('organization_id', orgId).neq('status', 'cancelled')
      .not('stripe_session_id', 'is', null).is('paid_at', null)
    const rows = (data ?? []).filter((r) => (r.is_single ? r.created_by === who.userId : who.isManager))
    if (rows.length === 0) return
    const stripe = await stripeForOrg(db, orgId)
    if (!stripe) return
    for (const r of rows) await settleJerseyCheckout(db, orgId, r.id, r.stripe_session_id!, stripe, r.id === cancelledId)
  } catch (e) {
    console.error('[jerseys] could not settle the checkout:', e)
  }
}

/** Cron: card checkouts nobody came back from (a closed tab, a missed webhook). */
export async function sweepJerseyCheckouts(db: Db): Promise<string[]> {
  const log: string[] = []
  const { data } = await db.from('team_jersey_orders').select('id, organization_id, stripe_session_id')
    .not('stripe_session_id', 'is', null).is('paid_at', null).limit(200)
  const stripes = new Map<string, Stripe | null>()
  for (const r of data ?? []) {
    try {
      if (!stripes.has(r.organization_id)) stripes.set(r.organization_id, await stripeForOrg(db, r.organization_id))
      const stripe = stripes.get(r.organization_id)
      if (!stripe || !r.stripe_session_id) continue
      const outcome = await settleJerseyCheckout(db, r.organization_id, r.id, r.stripe_session_id, stripe, false)
      if (outcome !== 'waiting') log.push(`jersey sweep: order ${r.id} ${outcome}`)
    } catch (e) {
      log.push(`jersey sweep: order ${r.id} check failed: ${e instanceof Error ? e.message : e}`)
    }
  }
  return log
}

/** Sessions close by themselves after this long (Stripe's minimum is 30 minutes). */
export const JERSEY_SESSION_SECONDS = 31 * 60
