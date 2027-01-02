/**
 * Paying for a team's jerseys (pure, tested in jersey-pay.test.ts): what's
 * owed, the lines Stripe charges, how it can be paid, and what counts in the
 * reports. One payment per order, by the captain.
 */
import { computeTax, ratesForScope, type OrgTaxRate } from '@/lib/tax'
import { linePriceCents, orderTotalCents, type JerseyLine, type JerseyProduct } from '@/lib/jersey'

type Priced = Pick<JerseyProduct, 'name' | 'priceCents' | 'sizes'>
type Sized = Pick<JerseyLine, 'size'>

export interface JerseyDue {
  subtotalCents: number
  /** Added on top (exclusive) or already inside the price (inclusive). */
  taxLines: { displayName: string; percentage: number; taxCents: number }[]
  taxCents: number
  inclusive: boolean
  totalCents: number
}

/** The whole order with merch-scoped sales tax. */
export function jerseyDue(product: Priced, lines: Sized[], rates: OrgTaxRate[]): JerseyDue {
  const mine = ratesForScope(rates, 'merch')
  const shirts = orderTotalCents(product, lines)
  const t = computeTax(shirts, mine)
  return {
    subtotalCents: shirts, taxLines: t.lines.filter((l) => l.taxCents > 0), taxCents: t.taxCents,
    inclusive: mine.some((r) => r.inclusive), totalCents: t.totalCents,
  }
}

/** Stripe's lines: shirts grouped by price, then the tax. They add up to `due.totalCents` exactly. */
export function chargeLines(product: Priced, lines: Sized[], due: JerseyDue): { name: string; unitCents: number; quantity: number }[] {
  const byPrice = new Map<number, { quantity: number; sizes: Set<string> }>()
  for (const l of lines) {
    const price = linePriceCents(product, l.size)
    const g = byPrice.get(price) ?? { quantity: 0, sizes: new Set<string>() }
    g.quantity++
    if (l.size) g.sizes.add(l.size)
    byPrice.set(price, g)
  }
  const shirts = [...byPrice.entries()].sort(([a], [b]) => a - b).filter(([price]) => price > 0)
    .map(([unitCents, g]) => ({ name: byPrice.size > 1 ? `${product.name} (${[...g.sizes].join(', ')})` : product.name, unitCents, quantity: g.quantity }))
  const tax = due.inclusive ? [] : due.taxLines.map((t) => ({ name: `${t.displayName} (${t.percentage}%)`, unitCents: t.taxCents, quantity: 1 }))
  return [...shirts, ...tax]
}

/** Which ways this order can be paid, and the instructions for paying without a card. */
export function payOptions({ hasStripe, shopMode, productInstructions, shopInstructions, registrationInstructions }: {
  hasStripe: boolean
  /** Admin → Settings → Payment setup: 'manual' = the shop doesn't take cards. */
  shopMode: string | null | undefined
  productInstructions: string | null
  shopInstructions: string | null | undefined
  registrationInstructions: string | null | undefined
}): { card: boolean; later: boolean; instructions: string | null } {
  const card = hasStripe && shopMode !== 'manual'
  const own = productInstructions?.trim() || null
  // Never a dead end: a club without cards always takes "pay later".
  return {
    card, later: !card || !!own,
    instructions: own ?? (card ? null : shopInstructions?.trim() || registrationInstructions?.trim() || null),
  }
}

export type JerseyPayState = 'unpaid' | 'paid' | 'part_refunded' | 'refunded'
export function payState(p: { paidAt: string | null; paidCents: number | null; refundedCents: number }): JerseyPayState {
  if (!p.paidAt) return 'unpaid'
  if (p.refundedCents <= 0) return 'paid'
  return p.refundedCents >= (p.paidCents ?? 0) ? 'refunded' : 'part_refunded'
}
export const PAY_STATE_LABEL: Record<JerseyPayState, string> = { unpaid: 'Not paid', paid: 'Paid', part_refunded: 'Part refunded', refunded: 'Refunded' }

export interface JerseyMoneyRow {
  paid_cents: number | null
  due_tax_cents: number | null
  paid_at: string | null
  refunded_cents: number | null
  refunded_at: string | null
}

/**
 * Jersey money in a period, by the reports' rules: a payment counts gross on
 * the day it was paid, a refund on the day it was given (a cancelled order's
 * money still counts, so what was kept isn't lost).
 */
export function jerseyMoney(rows: JerseyMoneyRow[], inRange: (iso: string) => boolean) {
  let revenueCents = 0, taxCents = 0, refundedCents = 0
  const moves: { at: string; cents: number }[] = []
  for (const r of rows) {
    if (r.paid_at && inRange(r.paid_at)) {
      revenueCents += r.paid_cents ?? 0
      taxCents += r.due_tax_cents ?? 0
      moves.push({ at: r.paid_at, cents: r.paid_cents ?? 0 })
    }
    if (r.refunded_at && (r.refunded_cents ?? 0) > 0 && inRange(r.refunded_at)) {
      refundedCents += r.refunded_cents ?? 0
      moves.push({ at: r.refunded_at, cents: -(r.refunded_cents ?? 0) })
    }
  }
  return { revenueCents, taxCents, refundedCents, moves }
}
