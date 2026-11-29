import type { LeagueResultRow } from '@/lib/league-results'
import type { StandingsSortMethod, TeamStanding } from '@/lib/bracket'
import { accumulateGameResult, countsForStandings, emptyTeamStat, isVolleyballSport, type TeamStatTotals } from '@/lib/standings'

/**
 * Standings for playoff seeding: the playoff roster preview on the bracket
 * page AND seedBracket read this, so the order an admin sees before generating
 * is the order the bracket is seeded with — and both match the public
 * standings tab (same fold: `accumulateGameResult`, `countsForStandings`; same
 * sort settings: `seedingSortSettings` → `seedFromStandings`). Pure; tested.
 *
 * The bracket page used to fold results by hand without set scores, forfeits,
 * exhibitions or the event's tiebreak setting, so teams level on wins could
 * come out in a different order from the standings (7th and 8th swapped).
 */

export type SeedingScope = 'all' | 'pool_only' | 'regular_only'

export interface SeedingTeam {
  id: string
  name: string
  division_id?: string | null
  pool_id?: string | null
}

export function foldSeedingStandings(
  teams: SeedingTeam[],
  results: LeagueResultRow[],
  opts: { leagueId: string; sport: string | null; scope: SeedingScope },
): TeamStanding[] {
  const isVolleyball = isVolleyballSport(opts.sport)
  const ids = new Set(teams.map((t) => t.id))
  const stats = new Map<string, TeamStatTotals>()
  for (const r of results) {
    const game = r.game
    if (!game || game.status !== 'completed' || game.league_id !== opts.leagueId) continue
    if (!countsForStandings(game)) continue
    if (opts.scope === 'pool_only' && !game.pool_id) continue
    if (opts.scope === 'regular_only' && game.pool_id) continue
    const ht = game.home_team_id, at = game.away_team_id
    if (!ht || !at || !ids.has(ht) || !ids.has(at)) continue
    accumulateGameResult(stats, {
      homeTeamId: ht, awayTeamId: at,
      homeScore: r.home_score, awayScore: r.away_score,
      sets: r.sets as { home: number; away: number }[] | null,
      isForfeit: r.is_forfeit, forfeitTeamId: r.forfeit_team_id,
    }, isVolleyball)
  }
  return teams.map((t) => {
    const s = stats.get(t.id) ?? emptyTeamStat()
    return {
      teamId: t.id, teamName: t.name,
      divisionId: t.division_id ?? null, poolId: t.pool_id ?? null,
      wins: s.wins, losses: s.losses, ties: s.ties,
      pointsFor: s.pointsFor, pointsAgainst: s.pointsAgainst,
      setWins: s.setWins, setLosses: s.setLosses,
    }
  })
}

/** The event's own tiebreak settings, as the public standings tab reads them. */
export function seedingSortSettings(league: {
  sport?: string | null
  standings_pts_method?: string | null
  volleyball_standings_mode?: string | null
} | null | undefined): { ptsMethod: StandingsSortMethod; volleyballMode: 'match_based' | 'set_based' } {
  const ptsMethod = (league?.standings_pts_method ?? 'wins') as StandingsSortMethod
  const volleyballMode = isVolleyballSport(league?.sport) && league?.volleyball_standings_mode === 'set_based'
    ? 'set_based' : 'match_based'
  return { ptsMethod, volleyballMode }
}
