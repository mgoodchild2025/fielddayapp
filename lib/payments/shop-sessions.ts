import Stripe from 'stripe'
import { checkAndNotifyLowStock } from '@/actions/merchandise'
import {
  decideShopSession, sessionListsOrder, ABANDONED_AFTER_MS, LEGACY_LOOKBACK_MS, LEGACY_BEFORE,
} from '@/lib/payments/shop-session-rules'

/**
 * Shop orders a buyer took to Stripe Checkout and never paid for.
 *
 * The shop checkout saves the orders as `pending` and takes the stock before
 * sending the buyer to Stripe. They used to be cleared ONLY by Stripe's
 * `checkout.session.expired` webhook, which the setup guide never asked admins
 * to enable — so backed-out orders stayed pending forever, holding stock.
 * Now they're settled three ways, all through here:
 *   - the buyer comes back through Stripe's back link (`/shop?checkout=cancelled`),
 *   - the reminders cron sweeps pending orders older than ABANDONED_AFTER_MS,
 *   - the expired webhook, if it's enabled.
 * Plain module (not 'use server'): callers establish who is asking.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

const API_VERSION = '2026-05-27.dahlia' as const

export function orgStripe(secretKey: string): Stripe {
  return new Stripe(secretKey, { apiVersion: API_VERSION, typescript: true })
}

/**
 * Delete these still-pending orders and put their stock back. The delete
 * returns the rows it removed and only those are restocked, so two callers
 * releasing the same orders at once (webhook + sweep) restock once.
 */
export async function releaseShopOrders(db: Db, orgId: string, orderIds: string[]): Promise<number> {
  if (orderIds.length === 0) return 0
  const { data: removed } = await db
    .from('merchandise_orders')
    .delete()
    .in('id', orderIds)
    .eq('organization_id', orgId)
    .eq('status', 'pending')
    .select('id, variant_id, quantity')
  const rows = (removed ?? []) as { id: string; variant_id: string | null; quantity: number }[]
  for (const order of rows) {
    if (!order.variant_id) continue
    const { data: variant } = await db
      .from('merchandise_variants')
      .select('stock_quantity')
      .eq('id', order.variant_id)
      .maybeSingle()
    if (variant && variant.stock_quantity !== null) {
      await db
        .from('merchandise_variants')
        .update({ stock_quantity: variant.stock_quantity + order.quantity })
        .eq('id', order.variant_id)
    }
  }
  return rows.length
}

async function markShopOrdersPaid(db: Db, orgId: string, orderIds: string[]): Promise<void> {
  if (orderIds.length === 0) return
  await db
    .from('merchandise_orders')
    .update({ status: 'paid', paid_at: new Date().toISOString() })
    .in('id', orderIds)
    .eq('organization_id', orgId)
    .eq('status', 'pending')
  await checkAndNotifyLowStock(orgId, orderIds).catch(() => {})
}

/**
 * Settle the pending orders of one checkout session from Stripe's answer.
 * `buyerCancelled` = the buyer came back through the back link, so a still-open
 * session is closed at Stripe first (it can't be paid after that).
 */
export async function settleShopSession(
  db: Db, orgId: string, stripe: Stripe, sessionId: string, orderIds: string[], buyerCancelled: boolean,
): Promise<'paid' | 'released' | 'waiting'> {
  let session = await stripe.checkout.sessions.retrieve(sessionId)
  let action = decideShopSession(session, buyerCancelled)
  if (action === 'expire') {
    try {
      session = await stripe.checkout.sessions.expire(sessionId)
    } catch {
      // Paid or expired in the meantime: ask again.
      session = await stripe.checkout.sessions.retrieve(sessionId)
    }
    action = decideShopSession(session, false)
  }
  if (action === 'paid') { await markShopOrdersPaid(db, orgId, orderIds); return 'paid' }
  if (action === 'release') { await releaseShopOrders(db, orgId, orderIds); return 'released' }
  return 'waiting'
}

type PendingRow = { id: string; organization_id: string; user_id: string | null; stripe_session_id: string | null; created_at: string }

function bySession(rows: PendingRow[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const r of rows) {
    if (!r.stripe_session_id) continue
    map.set(r.stripe_session_id, [...(map.get(r.stripe_session_id) ?? []), r.id])
  }
  return map
}

/** The buyer backed out of Stripe: settle every checkout of theirs still pending on this site. */
export async function cancelBuyerShopCheckouts(db: Db, orgId: string, userId: string): Promise<number> {
  const { data: pay } = await db
    .from('org_payment_settings').select('stripe_secret_key').eq('organization_id', orgId).maybeSingle()
  if (!pay?.stripe_secret_key) return 0
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { data } = await db
    .from('merchandise_orders')
    .select('id, organization_id, user_id, stripe_session_id, created_at')
    .eq('organization_id', orgId)
    .eq('user_id', userId)
    .eq('status', 'pending')
    .not('stripe_session_id', 'is', null)
    .gte('created_at', since)
  const stripe = orgStripe(pay.stripe_secret_key)
  let released = 0
  for (const [sessionId, ids] of bySession((data ?? []) as PendingRow[])) {
    try {
      if (await settleShopSession(db, orgId, stripe, sessionId, ids, true) === 'released') released += ids.length
    } catch { /* Stripe unreachable: the sweep gets it later */ }
  }
  return released
}

/**
 * Cron: every online shop order still pending ABANDONED_AFTER_MS after it was
 * made, in orgs with Stripe. Orders with a session id are settled from it;
 * older orders (made before the id was kept) are matched to their session by
 * its metadata, and left alone when none is found — that's a pay-later order.
 */
export async function sweepAbandonedShopOrders(db: Db): Promise<string[]> {
  const log: string[] = []
  const before = new Date(Date.now() - ABANDONED_AFTER_MS).toISOString()
  const after = new Date(Date.now() - LEGACY_LOOKBACK_MS).toISOString()
  const { data } = await db
    .from('merchandise_orders')
    .select('id, organization_id, user_id, stripe_session_id, created_at')
    .eq('status', 'pending')
    .eq('sale_source', 'online')
    .is('registration_id', null)
    .is('payment_method', null)
    .lt('created_at', before)
    .gte('created_at', after)
    .limit(500)
  const rows = (data ?? []) as PendingRow[]
  if (rows.length === 0) return log

  const orgIds = [...new Set(rows.map((r) => r.organization_id))]
  const { data: pays } = await db
    .from('org_payment_settings').select('organization_id, stripe_secret_key').in('organization_id', orgIds)
  const keyOf = new Map<string, string>(
    ((pays ?? []) as { organization_id: string; stripe_secret_key: string | null }[])
      .filter((p) => p.stripe_secret_key).map((p) => [p.organization_id, p.stripe_secret_key as string]))

  for (const orgId of orgIds) {
    const key = keyOf.get(orgId)
    if (!key) continue // no Stripe: every pending order is pay-later
    const stripe = orgStripe(key)
    const mine = rows.filter((r) => r.organization_id === orgId)
    const sessions = bySession(mine)

    // Legacy orders: find the session that lists them (sessions made within
    // a few minutes of the order).
    // Only orders from before the id was kept: a newer order without one is a
    // pay-later order (or never reached Stripe), and needn't be looked up.
    for (const r of mine.filter((m) => !m.stripe_session_id && Date.parse(m.created_at) < Date.parse(LEGACY_BEFORE))) {
      try {
        const t = Math.floor(new Date(r.created_at).getTime() / 1000)
        const list = await stripe.checkout.sessions.list({ created: { gte: t - 120, lte: t + 600 }, limit: 100 })
        const s = list.data.find((x) => sessionListsOrder(x.metadata, r.id))
        if (!s) continue
        sessions.set(s.id, [...(sessions.get(s.id) ?? []), r.id])
        await db.from('merchandise_orders').update({ stripe_session_id: s.id })
          .eq('id', r.id).eq('organization_id', orgId)
      } catch (e) {
        log.push(`shop sweep: lookup failed for order ${r.id}: ${e instanceof Error ? e.message : e}`)
      }
    }

    for (const [sessionId, ids] of sessions) {
      try {
        const outcome = await settleShopSession(db, orgId, stripe, sessionId, ids, false)
        if (outcome !== 'waiting') log.push(`shop sweep: ${ids.length} order(s) ${outcome} (org ${orgId})`)
      } catch (e) {
        log.push(`shop sweep: session check failed (org ${orgId}): ${e instanceof Error ? e.message : e}`)
      }
    }
  }
  return log
}
