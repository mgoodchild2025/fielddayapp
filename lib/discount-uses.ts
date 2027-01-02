import type { createServiceRoleClient } from '@/lib/supabase/service'

/**
 * A discount code's uses: the purchases that hold it — one per registration,
 * team fee or shop checkout, however many payment rows it took (a retried card
 * checkout, a revisited $0 step). Failed payments and cancelled orders don't
 * count. The SAME rule drives the use count on Admin → Discount Codes, the
 * "Used by" list, and every usage-limit check (`isCodeUsedUp`) — the old
 * `discount_codes.use_count` counter went up on every checkout attempt
 * (6 "uses" for 3 purchases) and is no longer read.
 * Pure shaping tested in discount-uses.test.ts.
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
  registration_id?: string | null
  team_id?: string | null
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

/** The purchase a payment belongs to: its registration, else its team fee, else itself. */
export function purchaseKey(p: { id: string; registration_id?: string | null; team_id?: string | null }): string {
  return p.registration_id ? `r:${p.registration_id}` : p.team_id ? `t:${p.team_id}` : `p:${p.id}`
}

const SETTLED = new Set(['paid', 'manual', 'refunded'])

/** One payment per purchase: a settled one if any, else the newest. Failed payments never count. */
export function onePerPurchase<T extends { id: string; registration_id?: string | null; team_id?: string | null; status: string; created_at: string | null }>(rows: T[]): T[] {
  const best = new Map<string, T>()
  for (const r of rows) {
    if (r.status === 'failed') continue
    const k = purchaseKey(r)
    const prev = best.get(k)
    if (!prev) { best.set(k, r); continue }
    const settled = SETTLED.has(r.status), prevSettled = SETTLED.has(prev.status)
    if ((settled && !prevSettled) || (settled === prevSettled && (r.created_at ?? '') > (prev.created_at ?? ''))) best.set(k, r)
  }
  return [...best.values()]
}

function paymentStatus(status: string, amountCents: number): string {
  if (status === 'refunded') return 'Refunded'
  if (status === 'paid' || status === 'manual') return amountCents === 0 ? 'Free' : 'Paid'
  if (status === 'failed') return 'Failed'
  return 'Owes'
}

export function shapeDiscountUses(payments: PaymentUseRow[], orders: OrderUseRow[]): DiscountUse[] {
  const uses: DiscountUse[] = []
  for (const p of onePerPurchase(payments)) {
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
    if (o.status === 'cancelled') continue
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
      .select('id, registration_id, team_id, status, amount_cents, discount_cents, created_at, paid_at, league:leagues!payments_league_id_fkey(name), player:profiles!payments_user_id_fkey(full_name, email), registration:registrations!payments_registration_id_fkey(guest_name), team:teams!payments_team_id_fkey(name)')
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

/**
 * Uses per code (see the rule at the top). `excludeKey` leaves out one
 * purchase — the one being priced, so re-pricing a purchase that already
 * holds a limited code never locks it out of its own use.
 */
export async function discountUseCounts(db: Db, orgId: string, ids: string[], excludeKey?: string): Promise<Map<string, number>> {
  const counts = new Map<string, number>(ids.map((id) => [id, 0]))
  if (ids.length === 0) return counts
  const [{ data: payments, error: pErr }, { data: orders, error: oErr }] = await Promise.all([
    db.from('payments').select('id, registration_id, team_id, status, created_at, discount_code_id')
      .eq('organization_id', orgId).in('discount_code_id', ids).neq('status', 'failed').limit(10000),
    db.from('merchandise_orders').select('id, payment_id, discount_code_id')
      .eq('organization_id', orgId).in('discount_code_id', ids).neq('status', 'cancelled').limit(10000),
  ])
  if (pErr) throw new Error(pErr.message)
  if (oErr) throw new Error(oErr.message)
  const keys = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]))
  for (const p of payments ?? []) if (p.discount_code_id) keys.get(p.discount_code_id)?.add(purchaseKey(p))
  for (const o of orders ?? []) if (o.discount_code_id) keys.get(o.discount_code_id)?.add(`o:${o.payment_id ?? o.id}`)
  for (const [id, set] of keys) {
    if (excludeKey) set.delete(excludeKey)
    counts.set(id, set.size)
  }
  return counts
}

/** Has a limited code been used up (by purchases other than `excludeKey`)? */
export async function isCodeUsedUp(db: Db, orgId: string, code: { id: string; max_uses: number | null }, excludeKey?: string): Promise<boolean> {
  if (!code.max_uses) return false
  const counts = await discountUseCounts(db, orgId, [code.id], excludeKey)
  return (counts.get(code.id) ?? 0) >= code.max_uses
}
