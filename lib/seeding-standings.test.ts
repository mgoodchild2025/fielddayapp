import { describe, expect, it } from 'vitest'
import { foldSeedingStandings, seedingSortSettings } from './seeding-standings'
import { seedFromStandings } from './bracket'
import { accumulateGameResult, sortStandings, type TeamStat, type TeamStatTotals } from './standings'
import type { LeagueResultRow } from './league-results'

const L = 'league-1'
const teams = ['A', 'B', 'C', 'D'].map((n) => ({ id: n, name: `Team ${n}` }))
const game = (home: string, away: string, sets: [number, number][], extra: Partial<LeagueResultRow> = {}, g: Partial<LeagueResultRow['game']> = {}): LeagueResultRow => {
  const hw = sets.filter(([h, a]) => h > a).length
  return {
    home_score: hw, away_score: sets.length - hw, status: 'confirmed',
    sets: sets.map(([home, away]) => ({ home, away })), is_forfeit: false, forfeit_team_id: null,
    ...extra,
    game: { home_team_id: home, away_team_id: away, league_id: L, status: 'completed', pool_id: null, scheduled_at: null, is_exhibition: false, ...g },
  }
}

/** The public standings tab's order for the same results. */
function publicOrder(results: LeagueResultRow[], league: Parameters<typeof seedingSortSettings>[0] & { sport: string }) {
  const stats = new Map<string, TeamStatTotals>()
  for (const r of results) {
    if (r.game.is_exhibition) continue
    accumulateGameResult(stats, {
      homeTeamId: r.game.home_team_id!, awayTeamId: r.game.away_team_id!,
      homeScore: r.home_score, awayScore: r.away_score,
      sets: r.sets as { home: number; away: number }[], isForfeit: r.is_forfeit, forfeitTeamId: r.forfeit_team_id,
    }, true)
  }
  const rows: TeamStat[] = teams.map((t) => ({ id: t.id, name: t.name, ...(stats.get(t.id) ?? { matchesPlayed: 0, wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0, setWins: 0, setLosses: 0 }) }))
  return sortStandings(rows, league.sport, (league.volleyball_standings_mode ?? 'match_based') as 'match_based', (league.standings_pts_method ?? 'wins') as 'wins').map((t) => t.id)
}

function seedOrder(results: LeagueResultRow[], league: Parameters<typeof seedingSortSettings>[0] & { sport: string }) {
  const { ptsMethod, volleyballMode } = seedingSortSettings(league)
  const st = foldSeedingStandings(teams, results, { leagueId: L, sport: league.sport, scope: 'all' })
  return seedFromStandings(st, st.length, ptsMethod, volleyballMode).map((t) => t.teamId)
}

describe('seeding standings match the standings tab', () => {
  // C and D both go 1–2; C won its sets more convincingly, so C is ahead on set
  // differential. The old roster fold ignored sets and could flip them.
  const results = [
    game('A', 'B', [[25, 20], [25, 20]]),
    game('A', 'C', [[25, 20], [25, 20]]),
    game('A', 'D', [[25, 20], [25, 20]]),
    game('B', 'C', [[25, 20], [25, 20]]),
    game('B', 'D', [[25, 20], [25, 20]]),
    game('C', 'D', [[25, 10], [25, 10]]),
  ]
  for (const league of [
    { sport: 'volleyball', standings_pts_method: 'set_differential', volleyball_standings_mode: 'match_based' },
    { sport: 'volleyball', standings_pts_method: 'wins', volleyball_standings_mode: 'match_based' },
    { sport: 'volleyball', volleyball_standings_mode: 'set_based' },
  ]) {
    it(`${league.standings_pts_method ?? ''} ${league.volleyball_standings_mode}`, () => {
      expect(seedOrder(results, league)).toEqual(publicOrder(results, league))
      expect(seedOrder(results, league)).toEqual(['A', 'B', 'C', 'D'])
    })
  }

  it('exhibitions never count; forfeits do', () => {
    const r = [
      game('D', 'A', [[25, 0], [25, 0]], {}, { is_exhibition: true }),
      game('D', 'C', [], { home_score: 1, away_score: 0, is_forfeit: true, forfeit_team_id: 'C' }),
    ]
    const st = foldSeedingStandings(teams, r, { leagueId: L, sport: 'volleyball', scope: 'all' })
    expect(st.find((t) => t.teamId === 'D')).toMatchObject({ wins: 1, losses: 0, setWins: 0 })
    expect(st.find((t) => t.teamId === 'A')).toMatchObject({ wins: 0, losses: 0 })
  })

  it('dead-level teams are ordered by name, the same as the standings tab', () => {
    const league = { sport: 'volleyball' }
    expect(seedOrder([], league)).toEqual(publicOrder([], league))
    expect(seedOrder([], league)).toEqual(['A', 'B', 'C', 'D'])
  })

  it('pool_only / regular_only scopes', () => {
    const r = [game('A', 'B', [[25, 20]], {}, { pool_id: 'p1' }), game('C', 'D', [[25, 20]])]
    const pool = foldSeedingStandings(teams, r, { leagueId: L, sport: 'volleyball', scope: 'pool_only' })
    expect(pool.filter((t) => t.wins > 0).map((t) => t.teamId)).toEqual(['A'])
    const reg = foldSeedingStandings(teams, r, { leagueId: L, sport: 'volleyball', scope: 'regular_only' })
    expect(reg.filter((t) => t.wins > 0).map((t) => t.teamId)).toEqual(['C'])
  })
})
