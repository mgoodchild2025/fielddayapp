import type { createServiceRoleClient } from '@/lib/supabase/service'

/**
 * What an RSVP points at: a regular game (`games`) or a playoff match
 * (`bracket_matches`, migration 212). Ids are UUIDs, so one id never names
 * both; callers pass the id they render (a schedule row's id) and this works
 * out which it is. Not a server action: callers authorise first.
 */

type Db = ReturnType<typeof createServiceRoleClient>

export interface RsvpTarget {
  kind: 'game' | 'match'
  id: string
  leagueId: string
  homeTeamId: string | null
  awayTeamId: string | null
  scheduledAt: string | null
  court: string | null
}

/** The game_rsvps column that holds this kind of target. */
export function rsvpColumn(kind: RsvpTarget['kind']): 'game_id' | 'bracket_match_id' {
  return kind === 'game' ? 'game_id' : 'bracket_match_id'
}

/** The schedule-row id an RSVP row belongs to, whichever column holds it. */
export function rsvpTargetId(row: { game_id?: string | null; bracket_match_id?: string | null }): string | null {
  return row.game_id ?? row.bracket_match_id ?? null
}

/** Find the game, else the playoff match, with this id in this org. */
export async function loadRsvpTarget(db: Db, orgId: string, id: string): Promise<RsvpTarget | null> {
  const { data: game } = await db.from('games')
    .select('id, league_id, home_team_id, away_team_id, scheduled_at, court')
    .eq('id', id).eq('organization_id', orgId).maybeSingle()
  if (game) {
    return {
      kind: 'game', id, leagueId: game.league_id,
      homeTeamId: game.home_team_id, awayTeamId: game.away_team_id,
      scheduledAt: game.scheduled_at, court: game.court,
    }
  }
  const { data: match } = await db.from('bracket_matches')
    .select('id, team1_id, team2_id, scheduled_at, court, brackets!bracket_matches_bracket_id_fkey!inner(league_id, status)')
    .eq('id', id).eq('organization_id', orgId).maybeSingle()
  if (!match) return null
  const bracket = (Array.isArray(match.brackets) ? match.brackets[0] : match.brackets) as { league_id: string; status: string } | null
  if (!bracket) return null
  return {
    kind: 'match', id, leagueId: bracket.league_id,
    homeTeamId: match.team1_id, awayTeamId: match.team2_id,
    scheduledAt: match.scheduled_at, court: match.court,
  }
}
