import type { createServiceRoleClient } from '@/lib/supabase/service'
import { freeAgentFeeCents, type FreeAgentLeague } from '@/lib/free-agent'
import { isFreePlayer, FREE_PLAY_NOTE } from '@/lib/free-play'
import { getOrgTaxRates, ratesForScope, computeTax } from '@/lib/tax'

type Db = ReturnType<typeof createServiceRoleClient>

/**
 * A player choosing (or un-choosing) to be a free agent while signing up.
 * Takes ids on trust: callers establish who the player is first.
 * Backing out stops once there's any payment on the registration, so nobody
 * can shed a fee they owe by choosing again.
 */
export async function changeOwnFreeAgent(
  db: Db, orgId: string, userId: string, registrationId: string, on: boolean,
): Promise<{ error: string | null }> {
  const { data: reg } = await db.from('registrations')
    .select('id, status, free_agent, league:leagues!registrations_league_id_fkey(payment_mode, free_agent_price_cents)')
    .eq('id', registrationId).eq('organization_id', orgId).eq('user_id', userId).maybeSingle()
  if (!reg) return { error: 'Registration not found' }
  if (reg.free_agent === on) return { error: null }
  const league = Array.isArray(reg.league) ? reg.league[0] : reg.league
  if (on) {
    if (freeAgentFeeCents(league) <= 0) return { error: 'This event isn’t taking free agents.' }
  } else {
    const { data: payments } = await db.from('payments').select('id')
      .eq('organization_id', orgId).eq('registration_id', reg.id).limit(1)
    if (reg.status !== 'pending' || (payments && payments.length > 0)) {
      return { error: 'You’re registered as a free agent. Contact the organizer to change that.' }
    }
  }
  const { error } = await db.from('registrations').update({ free_agent: on })
    .eq('id', reg.id).eq('organization_id', orgId)
  return { error: error?.message ?? null }
}

/**
 * Put the free agent fee on a registration as money owed: a pending 'other'
 * payment, tax included, which the player settles from the register page. A
 * free-play player gets the $0 "Free play" record instead. Does nothing when
 * the registration already has a payment that is paid or on its way.
 */
export async function chargeFreeAgent(
  db: Db, orgId: string,
  reg: { id: string; user_id: string | null; league_id: string },
  league: FreeAgentLeague & { currency?: string | null },
): Promise<{ error: string | null; amountCents: number }> {
  const { data: rows, error: readError } = await db.from('payments').select('status, payment_method')
    .eq('organization_id', orgId).eq('registration_id', reg.id)
  if (readError) return { error: readError.message, amountCents: 0 }
  // An abandoned card attempt (pending, no method) isn't money on its way.
  if ((rows ?? []).some((p) => p.status === 'paid' || p.status === 'manual' || (p.status === 'pending' && p.payment_method))) {
    return { error: null, amountCents: 0 }
  }
  const base = { organization_id: orgId, registration_id: reg.id, user_id: reg.user_id, league_id: reg.league_id, payment_type: 'player', currency: league.currency ?? 'cad', payment_method: 'other' }
  if (await isFreePlayer(db, orgId, reg.user_id)) {
    const { error } = await db.from('payments').insert({ ...base, amount_cents: 0, tax_cents: 0, status: 'manual', notes: FREE_PLAY_NOTE, paid_at: new Date().toISOString() })
    return { error: error?.message ?? null, amountCents: 0 }
  }
  const tax = computeTax(freeAgentFeeCents(league), ratesForScope(await getOrgTaxRates(db, orgId), 'registrations'))
  const { error } = await db.from('payments').insert({ ...base, amount_cents: tax.totalCents, tax_cents: tax.taxCents, status: 'pending' })
  return { error: error?.message ?? null, amountCents: tax.totalCents }
}
