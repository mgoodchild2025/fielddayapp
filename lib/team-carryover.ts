import type { createServiceRoleClient } from '@/lib/supabase/service'
import { normalizeTeamName } from '@/lib/team-name-match'

/**
 * "Bring back a past team": a new event's team copied from one in an earlier
 * event — same name, colour and logo, and last time's players put on the new
 * team's roster plan as returning players (linked, so the captain invites them
 * in one tap; nobody is added to the team or registered on their behalf).
 * Used by `createTeam` (captain registering) and `adminCreateTeam`. Not a
 * server action: callers authorise first. Pure parts tested in
 * team-carryover.test.ts.
 */

type Db = ReturnType<typeof createServiceRoleClient>
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)
const ROSTER_ROLES = ['captain', 'coach', 'player', 'sub'] as const
type RosterRole = (typeof ROSTER_ROLES)[number]

export interface PastTeam {
  id: string
  name: string
  color: string | null
  logoUrl: string | null
  eventName: string
  /** Sorts newest first: the event's start date, else the team's creation. */
  playedAt: string
  playerCount: number
  captainUserId: string | null
  captainName: string | null
}

// ── Pure helpers ──────────────────────────────────────────────────────────────

/** The storage path of a logo in our team-logos bucket, if it is that team's. */
export function teamLogoPath(url: string | null | undefined, orgId: string, teamId: string): string | null {
  if (!url) return null
  const marker = '/team-logos/'
  const i = url.indexOf(marker)
  if (i < 0) return null
  const path = decodeURIComponent(url.slice(i + marker.length).split('?')[0])
  return path.startsWith(`${orgId}/${teamId}/`) && !path.includes('..') ? path : null
}

/** A captain's past teams: newest of each name (the same team over several seasons shows once). */
export function newestPerName(teams: PastTeam[]): PastTeam[] {
  const byName = new Map<string, PastTeam>()
  for (const t of [...teams].sort((a, b) => b.playedAt.localeCompare(a.playedAt))) {
    const key = normalizeTeamName(t.name)
    if (!byName.has(key)) byName.set(key, t)
  }
  return [...byName.values()]
}

export interface CarryMember { userId: string; name: string | null; email: string | null; role: string }

/** Roster-plan rows for last time's players: everyone but `skip`, one each, at most `room`. */
export function planCarryOver(members: CarryMember[], skip: Set<string>, room: number): { userId: string; name: string; email: string | null; role: RosterRole }[] {
  const seen = new Set<string>()
  const out: { userId: string; name: string; email: string | null; role: RosterRole }[] = []
  for (const m of members) {
    if (skip.has(m.userId) || seen.has(m.userId)) continue
    seen.add(m.userId)
    const role = (ROSTER_ROLES as readonly string[]).includes(m.role) ? m.role as RosterRole : 'player'
    out.push({ userId: m.userId, name: m.name?.trim() || m.email?.split('@')[0] || 'Player', email: m.email, role })
  }
  // Captains and coaches first, then by name — the order a captain reads a roster.
  const rank = (r: RosterRole) => (r === 'captain' ? 0 : r === 'coach' ? 1 : 2)
  out.sort((a, b) => rank(a.role) - rank(b.role) || a.name.localeCompare(b.name))
  return out.slice(0, Math.max(0, room))
}

// ── Loaders ───────────────────────────────────────────────────────────────────

type TeamRow = {
  id: string; name: string; color: string | null; logo_url: string | null; created_at: string | null; league_id: string
  leagues: { name: string; season_start_date: string | null } | { name: string; season_start_date: string | null }[] | null
}

async function describe(db: Db, rows: TeamRow[]): Promise<PastTeam[]> {
  if (rows.length === 0) return []
  const { data: members } = await db.from('team_members')
    .select('team_id, user_id, role, profiles!team_members_user_id_fkey(full_name)')
    .in('team_id', rows.map((t) => t.id))
    .in('status', ['active', 'inactive'])
  const count = new Map<string, number>()
  const captain = new Map<string, { userId: string; name: string | null }>()
  for (const m of members ?? []) {
    if (!m.user_id) continue
    count.set(m.team_id, (count.get(m.team_id) ?? 0) + 1)
    if (m.role === 'captain' && !captain.has(m.team_id)) {
      captain.set(m.team_id, { userId: m.user_id, name: one(m.profiles as { full_name: string | null } | null)?.full_name ?? null })
    }
  }
  return rows.map((t) => {
    const league = one(t.leagues)
    return {
      id: t.id, name: t.name, color: t.color, logoUrl: t.logo_url,
      eventName: league?.name ?? 'Past event',
      playedAt: league?.season_start_date ?? t.created_at ?? '',
      playerCount: count.get(t.id) ?? 0,
      captainUserId: captain.get(t.id)?.userId ?? null,
      captainName: captain.get(t.id)?.name ?? null,
    }
  })
}

/** Teams this player captained or coached in the org's other events — newest of each name. */
export async function loadCaptainPastTeams(db: Db, orgId: string, userId: string, excludeLeagueId: string): Promise<PastTeam[]> {
  try {
    const { data, error } = await db.from('team_members')
      .select('teams!team_members_team_id_fkey!inner(id, name, color, logo_url, created_at, league_id, organization_id, leagues!teams_league_id_fkey(name, season_start_date))')
      .eq('user_id', userId)
      .in('role', ['captain', 'coach'])
      .in('status', ['active', 'inactive'])
      .eq('teams.organization_id', orgId)
      .neq('teams.league_id', excludeLeagueId)
      .limit(100)
    if (error) throw new Error(error.message)
    const rows = (data ?? []).map((r) => one(r.teams as unknown as TeamRow | TeamRow[])).filter((t): t is TeamRow => !!t)
    return newestPerName(await describe(db, rows)).slice(0, 6)
  } catch (err) {
    console.error('[loadCaptainPastTeams]', err)
    return []
  }
}

/** Every team in the org's other events, newest first — for the admin's "Copy from a past team". */
export async function loadOrgPastTeams(db: Db, orgId: string, excludeLeagueId: string): Promise<PastTeam[]> {
  try {
    const { data, error } = await db.from('teams')
      .select('id, name, color, logo_url, created_at, league_id, leagues!teams_league_id_fkey(name, season_start_date)')
      .eq('organization_id', orgId)
      .neq('league_id', excludeLeagueId)
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) throw new Error(error.message)
    // Placeholder teams nobody played on ("Team 1", "A") aren't worth copying.
    const teams = (await describe(db, (data ?? []) as TeamRow[])).filter((t) => t.playerCount > 0)
    return teams.sort((a, b) => b.playedAt.localeCompare(a.playedAt) || a.name.localeCompare(b.name))
  } catch (err) {
    console.error('[loadOrgPastTeams]', err)
    return []
  }
}

// ── Copy forward ──────────────────────────────────────────────────────────────

/**
 * Copy `fromTeamId`'s logo onto `toTeamId` and put its players on the new
 * team's roster plan (linked to their accounts). Both teams must be in `orgId`
 * — callers check `fromTeamId`; the new team is theirs. Never throws: a team
 * that's been created stays created even if a copy step fails.
 */
export async function carryOverTeam(db: Db, opts: { orgId: string; fromTeamId: string; toTeamId: string; createdBy: string; skipUserIds: string[] }): Promise<void> {
  const { orgId, fromTeamId, toTeamId } = opts
  try {
    const [{ data: from }, { data: members }, { count: planned }] = await Promise.all([
      db.from('teams').select('name, logo_url, leagues!teams_league_id_fkey(name)').eq('id', fromTeamId).eq('organization_id', orgId).maybeSingle(),
      db.from('team_members')
        .select('user_id, role, profiles!team_members_user_id_fkey(full_name, email)')
        .eq('team_id', fromTeamId).in('status', ['active', 'inactive']),
      db.from('roster_notes').select('id', { count: 'exact', head: true }).eq('team_id', toTeamId),
    ])
    if (!from) { console.error('[carryOverTeam] source team not found', fromTeamId); return }

    // Logo: a copy of the file, so changing either team's logo later never
    // changes the other's. A logo from elsewhere is reused as is.
    if (from.logo_url) {
      const src = teamLogoPath(from.logo_url, orgId, fromTeamId)
      let logoUrl: string | null = src ? null : from.logo_url
      if (src) {
        const dest = `${orgId}/${toTeamId}/${src.split('/').pop()}`
        const { error } = await db.storage.from('team-logos').copy(src, dest)
        if (!error) logoUrl = `${db.storage.from('team-logos').getPublicUrl(dest).data.publicUrl}?t=${Date.now()}`
      }
      if (logoUrl) await db.from('teams').update({ logo_url: logoUrl }).eq('id', toTeamId).eq('organization_id', orgId)
    }

    const eventName = one(from.leagues as { name: string } | { name: string }[] | null)?.name
    const rows = planCarryOver(
      (members ?? []).filter((m) => !!m.user_id).map((m) => {
        const p = one(m.profiles as { full_name: string | null; email: string | null } | null)
        return { userId: m.user_id as string, name: p?.full_name ?? null, email: p?.email ?? null, role: m.role }
      }),
      new Set(opts.skipUserIds),
      50 - (planned ?? 0),
    )
    if (rows.length > 0) {
      await db.from('roster_notes').insert(rows.map((r) => ({
        organization_id: orgId,
        team_id: toTeamId,
        name: r.name,
        email: r.email,
        user_id: r.userId,
        invite_role: r.role,
        note: eventName ? `Played ${eventName}` : null,
        created_by: opts.createdBy,
      })))
    }
  } catch (err) {
    console.error('[carryOverTeam]', err)
  }
}
