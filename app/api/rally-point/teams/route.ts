/**
 * Rally Point: the Fieldday teams you play on, to bring into the game as a ready-made team.
 *   GET → { signedIn: false } or { signedIn: true, teams: [{ name, color, logo, event, org, year, players: [{ name, num, you }] }] }
 * Only teams the signed-in player is an active member of (newest first, at most 12). Teammates appear as "Sam L." with
 * the number on their player card in that org — never a full name, an email or an id.
 */
import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { fielddayRoster } from '@/lib/rally-point'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'private, no-store' }

export async function GET() {
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ signedIn: false }, { headers: NO_STORE })
  const db = createServiceRoleClient()

  const { data: mine } = await db.from('team_members').select('team_id').eq('user_id', user.id).eq('status', 'active').limit(100)
  const teamIds = [...new Set((mine ?? []).map((m) => m.team_id))]
  if (teamIds.length === 0) return NextResponse.json({ signedIn: true, teams: [] }, { headers: NO_STORE })

  const { data: teamRows } = await db.from('teams').select('id, name, color, logo_url, league_id, organization_id, created_at')
    .in('id', teamIds).order('created_at', { ascending: false }).limit(12)
  const teams = teamRows ?? []
  if (teams.length === 0) return NextResponse.json({ signedIn: true, teams: [] }, { headers: NO_STORE })
  const ids = teams.map((t) => t.id)
  const leagueIds = [...new Set(teams.map((t) => t.league_id))]
  const orgIds = [...new Set(teams.map((t) => t.organization_id))]

  const [members, leagues, orgs] = await Promise.all([
    db.from('team_members').select('team_id, user_id, role').in('team_id', ids).eq('status', 'active').limit(1000),
    db.from('leagues').select('id, name, season_start_date, created_at').in('id', leagueIds),
    db.from('organizations').select('id, name').in('id', orgIds),
  ])
  const userIds = [...new Set((members.data ?? []).map((m) => m.user_id).filter((u): u is string => !!u))]
  const [profiles, bios] = await Promise.all([
    userIds.length ? db.from('profiles').select('id, full_name').in('id', userIds) : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    userIds.length ? db.from('player_bios').select('organization_id, user_id, jersey_number').in('user_id', userIds).in('organization_id', orgIds) : Promise.resolve({ data: [] as { organization_id: string; user_id: string; jersey_number: string | null }[] }),
  ])
  const names = new Map((profiles.data ?? []).map((p) => [p.id, p.full_name]))
  const leagueOf = new Map((leagues.data ?? []).map((l) => [l.id, l]))
  const orgName = new Map((orgs.data ?? []).map((o) => [o.id, o.name]))

  return NextResponse.json({
    signedIn: true,
    teams: teams.map((t) => {
      const lg = leagueOf.get(t.league_id)
      const numbers = new Map((bios.data ?? []).filter((b) => b.organization_id === t.organization_id).map((b) => [b.user_id, b.jersey_number]))
      const when = lg?.season_start_date || lg?.created_at || t.created_at
      return {
        name: t.name,
        color: /^#[0-9a-f]{6}$/i.test(t.color ?? '') ? t.color : null,
        logo: t.logo_url ? t.id : null, // the game fetches it from /api/rally-point/logo/<id>
        event: lg?.name ?? '',
        org: orgName.get(t.organization_id) ?? '',
        year: when ? new Date(when).getUTCFullYear() : null,
        players: fielddayRoster((members.data ?? []).filter((m) => m.team_id === t.id), names, numbers, user.id).slice(0, 12),
      }
    }),
  }, { headers: NO_STORE })
}
