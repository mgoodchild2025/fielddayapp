import { headers } from 'next/headers'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { impersonationGrantsAdmin } from '@/lib/impersonation'
import { mayManageEvents } from '@/lib/event-access-rule'

export const NOT_YOUR_EVENT = 'You can only manage events you’re an organizer of.'

/** Where each kind of thing says which event it belongs to: [table, select, path to the event id]. */
const SOURCES = {
  league: ['leagues', 'id', ['id']],
  bracket: ['brackets', 'league_id', ['league_id']],
  match: ['bracket_matches', 'bracket:brackets!bracket_matches_bracket_id_fkey(league_id)', ['bracket', 'league_id']],
  team: ['teams', 'league_id', ['league_id']],
  teamMember: ['team_members', 'team:teams!team_members_team_id_fkey(league_id)', ['team', 'league_id']],
  game: ['games', 'league_id', ['league_id']],
  gameSub: ['game_subs', 'game:games!game_subs_game_id_fkey(league_id)', ['game', 'league_id']],
  session: ['event_sessions', 'league_id', ['league_id']],
  sessionRegistration: ['session_registrations', 'league_id', ['league_id']],
  registration: ['registrations', 'league_id', ['league_id']],
  pool: ['pools', 'league_id', ['league_id']],
  division: ['divisions', 'league_id', ['league_id']],
  document: ['league_documents', 'league_id', ['league_id']],
  adminDocument: ['admin_documents', 'league_id', ['league_id']],
  media: ['event_media', 'league_id', ['league_id']],
  socialPost: ['social_media_items', 'league_id', ['league_id']],
  sponsor: ['event_sponsors', 'league_id', ['league_id']],
  interest: ['event_interest', 'league_id', ['league_id']],
  organizer: ['league_organizers', 'league_id', ['league_id']],
  medal: ['medals', 'league_id', ['league_id']],
  stream: ['live_streams', 'league_id', ['league_id']],
  merchOrder: ['merchandise_orders', 'league_id', ['league_id']],
  pickupInvite: ['pickup_invites', 'league_id', ['league_id']],
  waiverSignature: ['waiver_signatures', 'league_id', ['league_id']],
  announcement: ['announcements', 'league_id', ['league_id']],
} as const

export type EventRefs = Partial<Record<keyof typeof SOURCES, string | null | undefined | (string | null | undefined)[]>>

/** The event each named thing belongs to (null when it isn't in this org or has no event). */
async function eventsOf(orgId: string, refs: EventRefs): Promise<(string | null)[]> {
  // The table name is chosen at run time, so the typed client can't follow it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createServiceRoleClient() as any
  const lists = await Promise.all((Object.keys(refs) as (keyof typeof SOURCES)[]).map(async (kind) => {
    const given = refs[kind]
    const named = (Array.isArray(given) ? given : [given]).filter((v) => v !== null && v !== undefined && v !== '')
    // Callers can send anything: an id that isn't text is refused, never skipped.
    if (named.some((v) => typeof v !== 'string')) return [null]
    const ids = [...new Set(named as string[])]
    const [table, select, path] = SOURCES[kind]
    const found: (string | null)[] = []
    // In batches: ids travel in the address, and answers stop at 1000 rows.
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100)
      const { data, error } = await db.from(table).select(`rowId:id, ${select}`).eq('organization_id', orgId).in('id', batch)
      if (error) console.error('[event-access]', kind, error.message)
      const rows = (error ? [] : data ?? []) as Record<string, unknown>[]
      const byId = new Map(rows.map((r) => [r.rowId as string, r]))
      for (const id of batch) {
        let v: unknown = byId.get(id)
        for (const key of path) v = (Array.isArray(v) ? v[0] : v as Record<string, unknown> | undefined)?.[key as never]
        found.push(typeof v === 'string' ? v : null)
      }
    }
    return found
  }))
  return lists.flat()
}

export type EventAccess =
  | { userId: string; role: 'org_admin' | 'league_admin'; error?: never }
  | { error: string; userId?: never; role?: never }

/**
 * May the signed-in person manage the event(s) these things belong to?
 *
 * Name EVERY id the caller sent, not just the event's: `{ league, bracket }`.
 * A league admin could otherwise pass their own event's id with another
 * event's bracket. Ids left undefined are skipped; naming nothing is a refusal.
 * Org admins (and a platform admin viewing as the org) pass without lookups.
 */
export async function assertEventAdmin(org: { id: string }, refs: EventRefs): Promise<EventAccess> {
  const { data: { user } } = await (await createServerClient()).auth.getUser()
  if (!user) return { error: 'Not authenticated' }
  if (impersonationGrantsAdmin((await headers()).get('x-impersonating'), user)) return { userId: user.id, role: 'org_admin' }

  const db = createServiceRoleClient()
  const { data: member } = await db.from('org_members').select('role')
    .eq('organization_id', org.id).eq('user_id', user.id).eq('status', 'active').maybeSingle()
  if (member?.role === 'org_admin') return { userId: user.id, role: 'org_admin' }
  if (member?.role !== 'league_admin') return { error: 'Admin access required' }

  const [events, { data: mine }] = await Promise.all([
    eventsOf(org.id, refs),
    db.from('league_organizers').select('league_id')
      .eq('organization_id', org.id).eq('user_id', user.id).eq('status', 'active'),
  ])
  const ok = mayManageEvents({ orgRole: member.role, events, organizerOf: (mine ?? []).map((m) => m.league_id as string) })
  return ok ? { userId: user.id, role: 'league_admin' } : { error: NOT_YOUR_EVENT }
}

/** The same question as a yes or no, for places a captain may also act. */
export async function isEventAdmin(org: { id: string }, refs: EventRefs): Promise<boolean> {
  return !(await assertEventAdmin(org, refs)).error
}

/** The people in the events this person organizes: registered, or on one of their teams. */
export async function peopleInMyEvents(orgId: string, userId: string): Promise<Set<string>> {
  const db = createServiceRoleClient()
  const { data: mine } = await db.from('league_organizers').select('league_id')
    .eq('organization_id', orgId).eq('user_id', userId).eq('status', 'active')
  const events = (mine ?? []).map((m) => m.league_id as string)
  const people = new Set<string>()
  if (events.length === 0) return people
  const PAGE = 1000 // answers stop at 1000 rows
  const all = async (read: (from: number) => PromiseLike<{ data: { user_id: string | null }[] | null }>) => {
    for (let from = 0; ; from += PAGE) {
      const { data } = await read(from)
      for (const r of data ?? []) if (r.user_id) people.add(r.user_id)
      if ((data ?? []).length < PAGE) return
    }
  }
  await Promise.all([
    all((from) => db.from('registrations').select('user_id').eq('organization_id', orgId).in('league_id', events)
      .order('id').range(from, from + PAGE - 1)),
    all((from) => db.from('team_members').select('user_id, teams!team_members_team_id_fkey!inner(league_id)')
      .eq('organization_id', orgId).eq('status', 'active').in('teams.league_id', events)
      .order('id').range(from, from + PAGE - 1)),
  ])
  return people
}

/** Is everyone on this list in an event this person organizes? */
export async function organizesAll(orgId: string, userId: string, userIds: string[]): Promise<boolean> {
  if (userIds.length === 0) return false
  const people = await peopleInMyEvents(orgId, userId)
  return userIds.every((id) => people.has(id))
}
