import type { createServiceRoleClient } from '@/lib/supabase/service'

/**
 * "Used by" for a discount code: every registration payment and shop order
 * that carries it. Admin-only data — loaded by `getDiscountUses` (actions/
 * discounts.ts) after the admin check. Pure shaping tested in
 * discount-uses.test.ts.
 */

type Db = ReturnType<typeof createServiceRoleClient>
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)

export interface DiscountUse {
  key: string
  kind: 'registration' | 'shop'
  name: string
  /** The event, or "Shop". */
  where: string
  at: string
  savedCents: number
  /** Paid / Owes / Refunded / Free — how the purchase stands now. */
  status: string
}

export interface PaymentUseRow {
  id: string
  status: string
  amount_cents: number
  discount_cents: number
  created_at: string | null
  paid_at: string | null
  league: { name: string } | { name: string }[] | null
  player: { full_name: string | null; email: string | null } | { full_name: string | null; email: string | null }[] | null
  registration: { guest_name: string | null } | { guest_name: string | null }[] | null
  /** Team fees (per-team events) carry the team, not a player registration. */
  team?: { name: string } | { name: string }[] | null
}

export interface OrderUseRow {
  id: string
  payment_id: string | null
  status: string
  discount_cents: number
  created_at: string
  buyer_name: string | null
  buyer: { full_name: string | null } | { full_name: string | null }[] | null
}

function paymentStatus(status: string, amountCents: number): string {
  if (status === 'refunded') return 'Refunded'
  if (status === 'paid' || status === 'manual') return amountCents === 0 ? 'Free' : 'Paid'
  if (status === 'failed') return 'Failed'
  return 'Owes'
}

export function shapeDiscountUses(payments: PaymentUseRow[], orders: OrderUseRow[]): DiscountUse[] {
  const uses: DiscountUse[] = []
  for (const p of payments) {
    const player = one(p.player)
    const team = one(p.team ?? null)
    uses.push({
      key: `p:${p.id}`,
      kind: 'registration',
      name: team?.name
        ? `${team.name} · team fee`
        : player?.full_name?.trim() || one(p.registration)?.guest_name?.trim() || player?.email?.split('@')[0] || 'Player',
      where: one(p.league)?.name ?? 'Event',
      at: p.paid_at ?? p.created_at ?? '',
      savedCents: p.discount_cents ?? 0,
      status: paymentStatus(p.status, p.amount_cents),
    })
  }
  // A shop checkout is one order row per item, all carrying the code: one use.
  const byCheckout = new Map<string, DiscountUse>()
  for (const o of orders) {
    const k = o.payment_id ?? o.id
    const prev = byCheckout.get(k)
    if (prev) { prev.savedCents += o.discount_cents ?? 0; continue }
    byCheckout.set(k, {
      key: `o:${k}`,
      kind: 'shop',
      name: one(o.buyer)?.full_name?.trim() || o.buyer_name?.trim() || 'Shop customer',
      where: 'Shop',
      at: o.created_at,
      savedCents: o.discount_cents ?? 0,
      status: o.status === 'cancelled' ? 'Cancelled' : o.status === 'pending' ? 'Owes' : 'Paid',
    })
  }
  uses.push(...byCheckout.values())
  return uses.sort((a, b) => b.at.localeCompare(a.at))
}

export async function loadDiscountUses(db: Db, orgId: string, discountId: string): Promise<DiscountUse[]> {
  const [{ data: payments, error: pErr }, { data: orders, error: oErr }] = await Promise.all([
    db.from('payments')
      .select('id, status, amount_cents, discount_cents, created_at, paid_at, league:leagues!payments_league_id_fkey(name), player:profiles!payments_user_id_fkey(full_name, email), registration:registrations!payments_registration_id_fkey(guest_name), team:teams!payments_team_id_fkey(name)')
      .eq('organization_id', orgId).eq('discount_code_id', discountId)
      .order('created_at', { ascending: false }).limit(500),
    db.from('merchandise_orders')
      .select('id, payment_id, status, discount_cents, created_at, buyer_name, buyer:profiles!merchandise_orders_user_id_fkey(full_name)')
      .eq('organization_id', orgId).eq('discount_code_id', discountId)
      .order('created_at', { ascending: false }).limit(500),
  ])
  if (pErr) throw new Error(pErr.message)
  if (oErr) throw new Error(oErr.message)
  return shapeDiscountUses((payments ?? []) as PaymentUseRow[], (orders ?? []) as OrderUseRow[])
}
