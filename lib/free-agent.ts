/**
 * Free agents (migration 234). In a per-team event the TEAM owes the fee and
 * players owe nothing, except a free agent: someone who isn't part of a paying
 * team and pays the event's free agent fee themselves, on top of the team fee.
 * Pure, tested in free-agent.test.ts.
 */

export interface FreeAgentLeague {
  payment_mode?: string | null
  free_agent_price_cents?: number | null
}

/** What a free agent pays in this event before discounts and tax; 0 = it doesn't take them. */
export function freeAgentFeeCents(league: FreeAgentLeague | null | undefined): number {
  return league?.payment_mode === 'per_team' ? Math.max(0, league.free_agent_price_cents ?? 0) : 0
}

/** Is this registrant charged the free agent fee? (The mark means nothing once an event is paid per player.) */
export function isPayingFreeAgent(
  league: FreeAgentLeague | null | undefined,
  reg: { free_agent?: boolean | null } | null | undefined,
): boolean {
  return league?.payment_mode === 'per_team' && !!reg?.free_agent
}

/** Does the player owe for themselves, or does their team carry the fee? */
export function owesOwnFee(
  league: FreeAgentLeague | null | undefined,
  reg: { free_agent?: boolean | null } | null | undefined,
): boolean {
  return league?.payment_mode !== 'per_team' || isPayingFreeAgent(league, reg)
}

interface PaymentLite { status: string | null; payment_method?: string | null }
const settled = (p: PaymentLite) => p.status === 'paid' || p.status === 'manual'

/**
 * Should a free agent be asked how they'll pay? Not once it's paid, or once
 * they chose e-transfer / cash / cheque (the organizer collects it). A pending
 * 'other' row is the amount an admin put on their account: still to choose.
 */
export function freeAgentMustChoosePayment(payments: PaymentLite[]): boolean {
  return !payments.some((p) => settled(p)
    || (p.status === 'pending' && ['etransfer', 'cash', 'cheque'].includes(p.payment_method ?? '')))
}
