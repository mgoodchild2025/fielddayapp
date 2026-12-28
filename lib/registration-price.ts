import { getSeasonPassQuote } from '@/lib/season-pass'
import { isFreePlayer } from '@/lib/free-play'
import { freeAgentFeeCents, isPayingFreeAgent } from '@/lib/free-agent'
import { isCodeUsedUp } from '@/lib/discount-uses'
import type { createServiceRoleClient } from '@/lib/supabase/service'

type Db = ReturnType<typeof createServiceRoleClient>

export interface PriceableLeague {
  price_cents: number | null
  drop_in_price_cents?: number | null
  early_bird_price_cents?: number | null
  early_bird_deadline?: string | null
  event_type?: string | null
  season_pass_prorate?: boolean | null
  payment_mode?: string | null
  free_agent_price_cents?: number | null
}

/**
 * What a registration costs before discounts and tax — the ONE server-side
 * price. The Stripe checkout and the offline (e-transfer/cash/cheque) actions
 * both use it, so a card payer and an offline payer always owe the same, and
 * nothing the browser sends can change it.
 *  - drop-in session → drop_in_price_cents (falls back to price_cents)
 *  - early bird (before the deadline, not drop-ins) → early_bird_price_cents
 *  - season pass on a drop-in event with proration → the prorated quote
 *  - the registrant is a free-play player in this org (`userId`) → 0
 *  - a free agent in a per-team event (`freeAgent`) → free_agent_price_cents
 *    (never the team's price, and no early bird)
 */
export async function registrationBasePriceCents(
  db: Db,
  orgId: string,
  leagueId: string,
  league: PriceableLeague,
  registrationType: string | null | undefined,
  /** The registrant: a free-play player's own registration costs nothing. */
  userId?: string | null,
  /** When it was signed up for: a code added later keeps the early-bird price. */
  at: Date = new Date(),
  /** registrations.free_agent: pass it wherever the event may be per-team. */
  freeAgent?: boolean | null,
): Promise<{ priceCents: number; isDropIn: boolean; earlyBirdActive: boolean; passQuoteLabel: string | null; freePlay: boolean }> {
  const isDropIn = registrationType === 'drop_in'
  if (userId && await isFreePlayer(db, orgId, userId)) {
    return { priceCents: 0, isDropIn, earlyBirdActive: false, passQuoteLabel: null, freePlay: true }
  }
  if (isPayingFreeAgent(league, { free_agent: freeAgent })) {
    return { priceCents: freeAgentFeeCents(league), isDropIn: false, earlyBirdActive: false, passQuoteLabel: 'Free agent', freePlay: false }
  }
  const earlyBirdActive = !isDropIn && league.early_bird_price_cents != null && league.early_bird_deadline != null && at < new Date(league.early_bird_deadline)
  let priceCents: number = isDropIn
    ? (league.drop_in_price_cents ?? league.price_cents ?? 0)
    : (earlyBirdActive ? league.early_bird_price_cents! : (league.price_cents ?? 0))

  let passQuoteLabel: string | null = null
  if (!isDropIn && league.event_type === 'drop_in' && league.season_pass_prorate && priceCents > 0) {
    const quote = await getSeasonPassQuote(db, orgId, leagueId, {
      fullPriceCents: priceCents,
      prorate: true,
      floorCents: league.drop_in_price_cents ?? null,
    })
    priceCents = quote.priceCents
    if (quote.prorated) passQuoteLabel = `Season pass — ${quote.remainingSessions} remaining session${quote.remainingSessions !== 1 ? 's' : ''}`
  }
  return { priceCents, isDropIn, earlyBirdActive, passQuoteLabel, freePlay: false }
}

/**
 * A per-team event's team fee before discounts and tax — early bird applies
 * here too. The event page advertised "$X / team (Early Bird)" while the team
 * checkout and offline paths charged the full price. `at`: when the team was
 * charged, so a code added later comes off the early-bird price it signed up at.
 */
export function teamFeeCents(league: Pick<PriceableLeague, 'price_cents' | 'early_bird_price_cents' | 'early_bird_deadline'>, at: Date = new Date()): number {
  const earlyBirdActive = league.early_bird_price_cents != null && league.early_bird_deadline != null && at < new Date(league.early_bird_deadline)
  return earlyBirdActive ? league.early_bird_price_cents! : (league.price_cents ?? 0)
}

/**
 * Re-validate a discount code server-side and apply it (never trust a
 * client-computed amount). Invalid / expired / used-up / wrong-scope codes
 * apply nothing. A code created for one event applies only to that event
 * (`leagueId`) — the client-side check alone let its id be sent for any event.
 *
 * `alreadyCounted`: this purchase already holds the code (its payment row
 * carries it and the use was counted), so the usage limit is not checked
 * again — otherwise a one-use code would vanish when the same player
 * re-selected their payment method.
 */
export async function applyDiscountCode(
  db: Db,
  orgId: string,
  discountId: string | null | undefined,
  priceCents: number,
  scope: 'leagues' | 'dropins',
  /** purchaseKey: this purchase ('r:<registrationId>' / 't:<teamId>'), left out of the usage count. */
  opts: { leagueId: string | null; alreadyCounted?: boolean; purchaseKey?: string },
): Promise<{ priceCents: number; discount: { id: string; type: string; value: number; cents: number } | null }> {
  if (!discountId || priceCents <= 0) return { priceCents, discount: null }
  const { data: d } = await db
    .from('discount_codes')
    .select('id, type, value, active, expires_at, max_uses, use_count, applies_to, league_id')
    .eq('id', discountId)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (
    !d || !d.active ||
    (d.expires_at && new Date(d.expires_at) <= new Date()) ||
    (!opts.alreadyCounted && d.max_uses && await isCodeUsedUp(db, orgId, d, opts.purchaseKey)) ||
    !(d.applies_to === 'all' || d.applies_to === scope) ||
    (d.league_id && d.league_id !== opts.leagueId)
  ) return { priceCents, discount: null }
  const reduction = d.type === 'percent'
    ? Math.round(priceCents * d.value / 100)
    : Math.min(d.value * 100, priceCents)
  return { priceCents: Math.max(0, priceCents - reduction), discount: { id: d.id, type: d.type, value: d.value, cents: reduction } }
}

/**
 * Count one use of a discount code. Called by the SERVER wherever a code is
 * first attached to a purchase (Stripe checkout creation, an offline payment
 * selection) — never by the browser, which could skip the call to reuse a
 * limited code forever or repeat it to exhaust someone's promotion.
 */
export async function countDiscountUse(db: Db, discountId: string): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (db as any).rpc('increment_discount_use', { discount_id: discountId })
}
