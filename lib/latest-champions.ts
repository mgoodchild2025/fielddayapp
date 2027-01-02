import type { createServiceRoleClient } from '@/lib/supabase/service'
import { yearInTimezone } from '@/lib/format-time'

export interface LatestChampion {
  id: string
  year: number
  teamName: string
  leagueName: string
  logoUrl: string | null
  color: string | null
}

/** The newest title winners, for the home page strip. Never throws: no medals, no strip. */
export async function getLatestChampions(
  db: ReturnType<typeof createServiceRoleClient>, orgId: string, timezone: string, limit = 3,
): Promise<LatestChampion[]> {
  const { data } = await db
    .from('medals')
    .select('id, league_name, team_name, team_id, awarded_at')
    .eq('organization_id', orgId)
    .eq('placement', 'gold')
    .order('awarded_at', { ascending: false })
    .limit(limit)
  const medals = data ?? []
  const teamIds = medals.map((m) => m.team_id).filter((id): id is string => !!id)
  const { data: teams } = teamIds.length
    ? await db.from('teams').select('id, logo_url, color').in('id', teamIds)
    : { data: [] }
  return medals.map((m) => {
    const team = (teams ?? []).find((t) => t.id === m.team_id)
    return {
      id: m.id,
      year: yearInTimezone(m.awarded_at, timezone),
      teamName: m.team_name,
      leagueName: m.league_name,
      logoUrl: team?.logo_url ?? null,
      color: team?.color ?? null,
    }
  })
}
