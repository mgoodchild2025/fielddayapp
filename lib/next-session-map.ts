import type { createServiceRoleClient } from '@/lib/supabase/service'
import { sessionOccupancy, type NextSession } from '@/lib/event-date-line'
import { countDropInRegsBySession } from '@/lib/session-counts'

type Db = ReturnType<typeof createServiceRoleClient>

interface SessionLeague {
  id: string
  event_type: string | null
  registration_mode?: string | null
  max_participants?: number | null
}

/** Each drop-in event's next session and its spots, counted exactly as the event page counts them. */
export async function getNextSessionMap(db: Db, orgId: string, leagues: SessionLeague[]): Promise<Map<string, NextSession>> {
  const out = new Map<string, NextSession>()
  const nowIso = new Date().toISOString()
  await Promise.all(leagues.filter((l) => l.event_type === 'drop_in').map(async (l) => {
    const { data: s } = await db
      .from('event_sessions')
      .select('id, scheduled_at, capacity, session_registrations(count)')
      .eq('league_id', l.id).eq('organization_id', orgId)
      .eq('session_registrations.status', 'registered')
      .neq('status', 'cancelled')
      .gte('scheduled_at', nowIso)
      .order('scheduled_at', { ascending: true })
      .limit(1)
      .maybeSingle()
    if (!s) return
    const [{ count: fullPass }, dropIns] = await Promise.all([
      db.from('registrations')
        .select('id', { count: 'exact', head: true })
        .eq('organization_id', orgId).eq('league_id', l.id).eq('status', 'active')
        .is('session_id', null)
        .or('registration_type.eq.season,registration_type.is.null'),
      countDropInRegsBySession(db, orgId, l.id, [s.id]),
    ])
    const { registeredCount, capacity } = sessionOccupancy({
      fullPass: fullPass ?? 0,
      sessionSignUps: (s.session_registrations as unknown as { count: number }[] | null)?.[0]?.count ?? 0,
      dropIns: dropIns.get(s.id) ?? 0,
      registrationMode: l.registration_mode ?? 'season',
      sessionCapacity: s.capacity,
      eventCapacity: l.max_participants ?? null,
    })
    out.set(l.id, { startsAt: s.scheduled_at, spotsLeft: capacity === null ? null : Math.max(0, capacity - registeredCount) })
  }))
  return out
}
