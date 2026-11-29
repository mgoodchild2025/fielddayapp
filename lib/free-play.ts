import type { createServiceRoleClient } from '@/lib/supabase/service'

/**
 * Free-play players (migration 214, `org_free_players`): staff, admins and
 * comped players whose OWN registrations cost nothing in the org. Read by
 * `registrationBasePriceCents` (so card checkout, offline payment and
 * self-activation all agree), recorded as a $0 'manual' payment noted
 * FREE_PLAY_NOTE so the ledger shows "Free play", never "Unpaid". Team fees
 * (per-team events) are the team's and are never waived by this.
 */

type Db = ReturnType<typeof createServiceRoleClient>

export const FREE_PLAY_NOTE = 'Free play'

export async function isFreePlayer(db: Db, orgId: string, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false
  const { data } = await db.from('org_free_players' as never)
    .select('user_id').eq('organization_id', orgId).eq('user_id', userId).maybeSingle()
  return !!data
}

/** A $0 payment row is a free-play record (the ledger shows it as "Free play"). */
export function isFreePlayPayment(p: { status?: string | null; amount_cents?: number | null; notes?: string | null } | null | undefined): boolean {
  return !!p && (p.status === 'manual' || p.status === 'paid') && (p.amount_cents ?? 0) === 0 && p.notes === FREE_PLAY_NOTE
}
