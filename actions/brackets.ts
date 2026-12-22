'use server'

import { revalidatePath } from 'next/cache'
import { routingClash } from '@/lib/bracket-route-clash'
import { after } from 'next/server'
import { headers } from 'next/headers'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { getCurrentOrg } from '@/lib/tenant'
import { requireEventAdmin } from '@/lib/auth'
import { requireScoringRole } from '@/lib/score-permissions'
import { recordAuditLog } from '@/lib/audit'
import { sendBracketResultAlerts } from '@/lib/game-result-alerts'
import { advanceWinner, advanceLoser } from '@/lib/bracket-advance'
import { parseLocalToUtc, formatGameTime } from '@/lib/format-time'
import { getInflowContext, inflowSpecFromContext, clearInboundRoutes, wireLeagueTierInflows } from '@/lib/tier-inflows'
import { applyRoster, renumberSeeds, EMPTY_ROSTER, type PlayoffRoster } from '@/lib/playoff-roster'
import type { TablesUpdate } from '@/types/database'
import { notifyScheduleDelay } from '@/lib/notify-schedule-delay'
import {
  generateSingleEliminationSpec,
  generateDoubleEliminationSpec,
  generate6TeamBracketSpec,
  generate14TeamAllPlaySpec,
  seedFromStandings,
  seedFromDivisionStandings,
  seedFromPoolStandings,
  generateFirstRoundPairings,
  nextPowerOf2,
  type TeamStanding,
  type BracketMatchSpec,
  sameRoundConflict,
} from '@/lib/bracket'
import { getLeagueConfirmedResults } from '@/lib/league-results'
import { foldSeedingStandings, seedingSortSettings, type SeedingScope } from '@/lib/seeding-standings'
import { orderByPoolPlace, separateFirstRoundPools, rankPlaceGroup } from '@/lib/pool-places'
import { type EventRefs } from '@/lib/event-access'

// ── Helpers ───────────────────────────────────────────────────────────────────

async function getOrgAndRequireAdmin(refs: EventRefs) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireEventAdmin(org, refs)
  return org
}

// Compute standings for a league from confirmed game results.
// gameFilter:
//   'regular_only' = only games with pool_id IS NULL (matches public "Overall Standings" tab)
//   'pool_only'    = only games with pool_id IS NOT NULL
//   'all'          = all games regardless of pool_id
// Returns standings + the league's standings_pts_method so seeding can use the same tiebreakers.
async function computeStandings(
  db: ReturnType<typeof createServiceRoleClient>,
  leagueId: string,
  orgId: string,
  gameFilter: SeedingScope = 'regular_only'
): Promise<{ standings: TeamStanding[]; ptsMethod: import('@/lib/bracket').StandingsSortMethod; sport: string | null; volleyballMode: 'match_based' | 'set_based' }> {
  const [{ data: teams }, results, { data: leagueRow }] = await Promise.all([
    db.from('teams').select('id, name, division_id, pool_id').eq('league_id', leagueId).eq('organization_id', orgId).eq('status', 'active'),
    getLeagueConfirmedResults(db, orgId, leagueId),
    db.from('leagues').select('sport, standings_pts_method, volleyball_standings_mode').eq('id', leagueId).maybeSingle(),
  ])
  const sport: string | null = leagueRow?.sport ?? null
  // Same fold and tiebreak settings as the public standings tab and the
  // bracket page's roster preview (lib/seeding-standings.ts).
  const standings = foldSeedingStandings(teams ?? [], results, { leagueId, sport, scope: gameFilter })
  return { standings, sport, ...seedingSortSettings(leagueRow) }
}

// ── createBracket ─────────────────────────────────────────────────────────────

const createBracketSchema = z.object({
  leagueId: z.string().uuid(),
  divisionId: z.string().uuid().optional(),
  name: z.string().min(1).default('Playoffs'),
  bracketType: z.enum(['single_elimination', 'double_elimination', 'all_play']).default('single_elimination'),
  seedingMethod: z.enum(['standings', 'pool_results', 'pool_results_flat', 'manual']).default('standings'),
  bracketSize: z.coerce.number().int().min(2),
  teamsAdvancing: z.coerce.number().int().min(2),
  thirdPlaceGame: z.boolean().default(false),
})

export async function createBracket(input: z.infer<typeof createBracketSchema>) {
  const parsed = createBracketSchema.safeParse(input)
  if (!parsed.success) return { error: 'Invalid input', bracketId: null }

  const org = await getOrgAndRequireAdmin({ league: parsed.data.leagueId, division: parsed.data.divisionId })
  const db = createServiceRoleClient()
  const d = parsed.data

  // Only one bracket per division (or per league if no division).
  // NOTE: .eq('division_id', null) never matches SQL NULL in PostgREST — the
  // no-division case must use .is(), otherwise the duplicate check silently
  // passed and allowed duplicate league-level brackets.
  const dupQuery = db
    .from('brackets')
    .select('id')
    .eq('league_id', d.leagueId)
    .eq('organization_id', org.id)
  const { data: existing } = await (
    d.divisionId ? dupQuery.eq('division_id', d.divisionId) : dupQuery.is('division_id', null)
  ).maybeSingle()

  if (existing) return { error: 'A bracket already exists for this scope. Delete it first.', bracketId: null }

  // Double elimination doesn't need a third-place game — the LB Final loser is naturally 3rd
  const thirdPlaceGame = d.bracketType === 'double_elimination' ? false : d.thirdPlaceGame


  const { data: bracket, error } = await db.from('brackets').insert({
    organization_id: org.id,
    league_id: d.leagueId,
    division_id: d.divisionId ?? null,
    name: d.name,
    bracket_type: d.bracketType,
    seeding_method: d.seedingMethod,
    bracket_size: d.bracketSize,
    teams_advancing: d.teamsAdvancing,
    third_place_game: thirdPlaceGame,
    status: 'setup',
  }).select('id').single()

  if (error) return { error: error.message, bracketId: null }

  revalidatePath(`/admin/events/${d.leagueId}/bracket`)
  return { error: null, bracketId: bracket.id as string }
}

// ── scaffoldBracket ───────────────────────────────────────────────────────────
// Creates placeholder bracket_matches (null team IDs + seed labels) so admins
// can assign dates before any teams have registered.
// Safe to call multiple times — deletes and rebuilds the match rows each time.

export async function scaffoldBracket(bracketId: string, leagueId: string) {
  const org = await getOrgAndRequireAdmin({ league: leagueId, bracket: bracketId })
  const db = createServiceRoleClient()


  const { data: bracket } = await db
    .from('brackets')
    .select('*')
    .eq('id', bracketId)
    .eq('organization_id', org.id)
    .single()

  if (!bracket) return { error: 'Bracket not found' }

  // Hand-built brackets have no generated shape to restore — rebuilding would
  // flatten the admin's work.
  if (bracket.bracket_type === 'custom') {
    return { error: 'This bracket is hand-built. Edit its matches directly — there is nothing to regenerate.' }
  }

  // Read this bracket's tier offset so labels and seed numbers use global ranks
  // (e.g. Tier 2 with seed_from=9 → "Seed 9" not "Seed 1", stored seed 9 not 1)

  const { data: tierRow } = await db
    .from('playoff_tiers')
    .select('seed_from')
    .eq('bracket_id', bracketId)
    .maybeSingle()
  const scaffoldSeedOffset = tierRow?.seed_from ? Math.max(0, (tierRow.seed_from as number) - 1) : 0

  // Preserve any schedule dates the admin may have already set

  const { data: existing } = await db
    .from('bracket_matches')
    .select('round_number, match_number, scheduled_at, court, notes')
    .eq('bracket_id', bracketId)
  const scheduleMap = new Map<string, { scheduled_at: string | null; court: string | null; notes: string | null }>()
  for (const m of existing ?? []) {
    scheduleMap.set(`${m.round_number}:${m.match_number}`, { scheduled_at: m.scheduled_at, court: m.court, notes: m.notes })
  }

  // Tiers that receive cross-tier drop-downs rebuild with the inflow shape
  // (flexible brackets Phase 2) — the standard generators would destroy it.
  const inflowCtx = await getInflowContext(db, bracketId)
  const spec = inflowCtx
    ? inflowSpecFromContext(inflowCtx, bracket.third_place_game)
    : bracket.bracket_type === 'all_play'
      ? (bracket.teams_advancing === 14 ? generate14TeamAllPlaySpec() : generate6TeamBracketSpec(bracket.third_place_game))
      : bracket.bracket_type === 'double_elimination'
        ? generateDoubleEliminationSpec(bracket.teams_advancing)
        : generateSingleEliminationSpec(bracket.teams_advancing, bracket.third_place_game)

  const allMatchSpecs = [
    ...spec.matches,
    ...(spec.thirdPlaceMatch ? [spec.thirdPlaceMatch] : []),
  ]

  // Delete existing matches (clearing routes other brackets point at us first —
  // the self-FKs have no ON DELETE and stale cross-tier routes must not survive)
  await clearInboundRoutes(db, bracketId)
  await db.from('bracket_matches').delete().eq('bracket_id', bracketId)

  // Insert placeholder matches with seed labels

  const { data: insertedMatches, error: insertError } = await db
    .from('bracket_matches')
    .insert(allMatchSpecs.map((m: BracketMatchSpec) => {
      const prev = scheduleMap.get(`${m.roundNumber}:${m.matchNumber}`)
      return {
        organization_id: org.id,
        bracket_id: bracketId,
        round_number: m.roundNumber,
        match_number: m.matchNumber,
        team1_id: null,
        team2_id: null,
        team1_label: (() => {
          if (spec.bestLoserSlot?.roundNumber === m.roundNumber && spec.bestLoserSlot?.matchNumber === m.matchNumber && spec.bestLoserSlot?.slot === 1) return 'Best Loser'
          return m.team1Seed ? `Seed ${m.team1Seed + scaffoldSeedOffset}` : null
        })(),
        team2_label: (() => {
          if (m.isBye) return 'Bye'
          if (spec.bestLoserSlot?.roundNumber === m.roundNumber && spec.bestLoserSlot?.matchNumber === m.matchNumber && spec.bestLoserSlot?.slot === 2) return 'Best Loser'
          return m.team2Seed ? `Seed ${m.team2Seed + scaffoldSeedOffset}` : null
        })(),
        team1_seed: m.team1Seed ? m.team1Seed + scaffoldSeedOffset : null,
        team2_seed: m.isBye ? null : (m.team2Seed ? m.team2Seed + scaffoldSeedOffset : null),
        is_bye: m.isBye,
        status: 'pending',
        // Restore schedule data if previously set
        scheduled_at: prev?.scheduled_at ?? null,
        court: prev?.court ?? null,
        notes: prev?.notes ?? null,
      }
    }))
    .select('id, round_number, match_number')

  if (insertError) return { error: insertError.message }

  // Build lookup: (roundNumber, matchNumber) → id
  const matchIdLookup = new Map<string, string>()
  for (const m of (insertedMatches ?? [])) {
    matchIdLookup.set(`${m.round_number}:${m.match_number}`, m.id)
  }

  await wireMatchReferences(db, allMatchSpecs, matchIdLookup)

  // Restore cross-tier drop-down routes in both directions (this bracket may
  // feed another tier, receive from one, or neither — the pass is idempotent).
  await wireLeagueTierInflows(db, org.id, leagueId)

  await db.from('brackets').update({ status: 'scaffold' }).eq('id', bracketId)

  revalidatePath(`/admin/events/${leagueId}/bracket`)
  return { error: null, matchCount: allMatchSpecs.length }
}

// ── seedBracket ───────────────────────────────────────────────────────────────
// Generates all bracket_matches from current standings and stores them.
// Idempotent: deletes existing matches first.
// Preserves any scheduled_at / court / notes set on scaffold matches.

export async function seedBracket(bracketId: string, leagueId: string, seedOverrides?: Record<number, string>) {
  const org = await getOrgAndRequireAdmin({ league: leagueId, bracket: bracketId })
  const db = createServiceRoleClient()


  const { data: bracket } = await db
    .from('brackets')
    .select('*')
    .eq('id', bracketId)
    .eq('organization_id', org.id)
    .single()

  if (!bracket) return { error: 'Bracket not found' }

  // Hand-built brackets are seeded by hand: seeding would delete every match
  // and rebuild from a generator spec, flattening the admin's shape.
  if (bracket.bracket_type === 'custom') {
    return { error: 'This bracket is hand-built. Seat teams directly in its match slots instead of seeding.' }
  }

  // Look up this bracket's tier (if any) to determine the seed offset.
  // e.g. Tier1 seed_from=1, Tier2 seed_from=9 → Tier2 skips the first 8 teams.

  const { data: tierRow } = await db
    .from('playoff_tiers')
    .select('seed_from, seed_to, config_id')
    .eq('bracket_id', bracketId)
    .maybeSingle()
  // A "losers only" tier (empty seed range) has no seeds to assign: its teams
  // arrive as the tier above plays its first round. Rebuilding it here would
  // only throw away teams that have already dropped in.
  if (tierRow && (tierRow.seed_to as number) < (tierRow.seed_from as number)) {
    return { error: 'This bracket fills itself with the first-round losers of the tier above — there is nothing to seed.' }
  }
  // seed_from is 1-based; convert to 0-based skip count (0 = no skip = top of standings)
  const seedOffset = tierRow?.seed_from ? Math.max(0, (tierRow.seed_from as number) - 1) : 0

  // ── Playoff roster (Phase A) ────────────────────────────────────────────────
  // The admin's field: teams sitting out are dropped under EVERY seeding method
  // (everyone below shifts up), and a saved custom order replaces the computed
  // one outright. Persisted on the config, so it survives every re-seed.
  let roster: PlayoffRoster = EMPTY_ROSTER
  if (tierRow?.config_id) {

    const { data: rosterRow } = await db
      .from('playoff_configs')
      .select('custom_seed_order, excluded_team_ids')
      .eq('id', tierRow.config_id)
      .maybeSingle()
    if (rosterRow) {
      roster = {
        customOrder: rosterRow.custom_seed_order ?? null,
        excluded: rosterRow.excluded_team_ids ?? [],
      }
    }
  }
  const excludedIds = new Set(roster.excluded)
  /** Drops teams sitting out before any seeding maths sees them. */
  const eligible = <T extends { teamId: string }>(list: T[]): T[] =>
    excludedIds.size === 0 ? list : list.filter((t) => !excludedIds.has(t.teamId))

  // Compute standings based on seeding method
  let seededTeams: TeamStanding[] = []

  if (roster.customOrder && roster.customOrder.length > 0) {
    // Hand-ordered field: the admin's order IS the seeding, whatever the
    // method would have computed. Standings still supply records for the
    // diagnostic list and the fallback order for teams added since the roster
    // was saved (applyRoster appends them).
    const statsScope = String(bracket.seeding_method).startsWith('pool') ? 'pool_only' : 'all'
    const { standings, ptsMethod, volleyballMode } = await computeStandings(db, leagueId, org.id, statsScope)
    const pool = bracket.division_id
      ? standings.filter((t) => t.divisionId === bracket.division_id)
      : standings
    const ordered = applyRoster(
      seedFromStandings(pool, pool.length, ptsMethod, volleyballMode),
      roster
    )
    seededTeams = renumberSeeds(ordered.slice(seedOffset, seedOffset + bracket.teams_advancing))
  } else if (bracket.seeding_method === 'standings' || bracket.seeding_method === 'manual') {
    // 'all' = overall standings (regular season + pool play combined), matching
    // the public "Overall Standings" tab. For events with no pool games this is
    // simply the regular-season order; when both exist, pool results are folded in.
    const { standings: allStandings, ptsMethod, volleyballMode } = await computeStandings(db, leagueId, org.id, 'all')
    const standings = eligible(allStandings)

    // Sort the full standings once so all tier slicing operates on the correct order.
    // seedFromStandings sorts internally, but slicing an unsorted array first would
    // pick the wrong teams. By pre-sorting we ensure slice(seedOffset, ...) always
    // skips exactly the right number of top-ranked teams.
    const sortedStandings = seedFromStandings(standings, standings.length, ptsMethod, volleyballMode)

    if (bracket.division_id) {
      const divTeams = sortedStandings.filter((t) => t.divisionId === bracket.division_id)
      // Slice from the offset and re-number seeds 1-N within this tier
      const sliced = divTeams.slice(seedOffset, seedOffset + bracket.teams_advancing)
      seededTeams = sliced.map((t, i) => ({ ...t, seed: i + 1 }))
    } else {
      const { data: divisions } = await db.from('divisions').select('id, name').eq('league_id', leagueId).eq('organization_id', org.id)

      if (divisions && divisions.length > 0) {
        if (seedOffset === 0) {
          // Top tier with divisions: use snake/wild-card seeding across divisions
          const divisionStandings = divisions.map((div) => ({
            divisionId: div.id,
            divisionName: div.name,
            teams: standings.filter((t) => t.divisionId === div.id),
          }))
          seededTeams = seedFromDivisionStandings(divisionStandings, bracket.teams_advancing)
        } else {
          // Lower tier: skip teams already in higher tiers, then take the next block
          const sliced = sortedStandings.slice(seedOffset, seedOffset + bracket.teams_advancing)
          seededTeams = sliced.map((t, i) => ({ ...t, seed: i + 1 }))
        }
      } else {
        // No divisions — skip the top seedOffset teams and take the next block
        const sliced = sortedStandings.slice(seedOffset, seedOffset + bracket.teams_advancing)
        seededTeams = sliced.map((t, i) => ({ ...t, seed: i + 1 }))
      }
    }
  } else if (
    bracket.seeding_method === 'pool_results' ||
    bracket.seeding_method === 'pool_results_alternating' ||
    bracket.seeding_method === 'pool_tiers' ||
    bracket.seeding_method === 'pool_places'
  ) {
    // Use pool-play game results for standings (not regular season games)
    const { standings: poolStandingsAll, ptsMethod, volleyballMode } = await computeStandings(db, leagueId, org.id, 'pool_only')
    const standings = eligible(poolStandingsAll)


    const { data: pools } = await db
      .from('pools')
      .select('id, name, sort_order')
      .eq('league_id', leagueId)
      .eq('organization_id', org.id)
      .order('sort_order', { ascending: true })

    const rankGroup = (group: TeamStanding[]) => rankPlaceGroup(group, ptsMethod, volleyballMode)
    const sortedPools = (pools ?? []).map((pool: { id: string }) =>
      seedFromStandings(standings.filter((t) => t.poolId === pool.id), Number.MAX_SAFE_INTEGER, ptsMethod, volleyballMode))

    if (pools && pools.length > 0) {
      if (bracket.seeding_method === 'pool_places') {
        // Every pool winner, then every runner-up, … — within a place, best
        // record first. This tier takes its slice (Gold 1–8, Silver 9–12), so
        // "top 2 per pool + the best 2 third places" falls out of the order.
        const slice = orderByPoolPlace(sortedPools, rankGroup, (t) => t.teamId).slice(seedOffset, seedOffset + bracket.teams_advancing)
        const placed = bracket.bracket_type === 'single_elimination'
          ? separateFirstRoundPools(slice, generateFirstRoundPairings(nextPowerOf2(Math.max(2, slice.length))))
          : slice
        seededTeams = placed.map((e, i) => ({ ...e.team, seed: i + 1 }))
      } else if (bracket.seeding_method === 'pool_tiers') {
        // Each tier maps to one pool by index.
        // Look up which index this bracket's tier has among all tiers for this league.

        const { data: tierRow } = await db
          .from('playoff_tiers')
          .select('config_id')
          .eq('bracket_id', bracketId)
          .maybeSingle()

        let tierIndex = 0
        if (tierRow?.config_id) {

          const { data: allTiers } = await db
            .from('playoff_tiers')
            .select('id, bracket_id')
            .eq('config_id', tierRow.config_id)
            .order('sort_order', { ascending: true })
          tierIndex = (allTiers ?? []).findIndex((t: { bracket_id: string | null }) => t.bracket_id === bracketId)
          if (tierIndex < 0) tierIndex = 0
        }

        const pool = pools[tierIndex]
        if (pool) {
          seededTeams = seedFromStandings(
            standings.filter((t) => t.poolId === pool.id),
            bracket.teams_advancing,
            ptsMethod,
            volleyballMode
          )
        }
      } else {
        // Shared: fetch advance_per_pool from the config if available

        const { data: tierRow } = await db
          .from('playoff_tiers')
          .select('config_id')
          .eq('bracket_id', bracketId)
          .maybeSingle()
        let advancePerPool: number[] | undefined
        if (tierRow?.config_id) {

          const { data: cfgRow } = await db
            .from('playoff_configs')
            .select('advance_per_pool')
            .eq('id', tierRow.config_id)
            .maybeSingle()
          advancePerPool = (cfgRow?.advance_per_pool as number[] | null) ?? undefined
        }

        const poolStandings = pools.map((pool: { id: string; name: string }) => ({
          poolId: pool.id,
          poolName: pool.name,
          teams: standings.filter((t) => t.poolId === pool.id),
        }))
        const order = bracket.seeding_method === 'pool_results_alternating' ? 'alternating' : 'block'
        if (seedOffset > 0) {
          // A lower tier (Silver, seeds 9+): the tiers above took their teams
          // with this same rule; this tier gets the teams left over, by pool
          // place then record. It used to rerun the top tier's pick, so Silver
          // was seeded with Gold's teams.
          const above = new Set(seedFromPoolStandings(poolStandings, seedOffset, order, advancePerPool).map((t) => t.teamId))
          const rest = sortedPools.map((pool) => pool.filter((t) => !above.has(t.teamId)))
          seededTeams = orderByPoolPlace(rest, rankGroup, (t) => t.teamId)
            .slice(0, bracket.teams_advancing)
            .map((e, i) => ({ ...e.team, seed: i + 1 }))
        } else {
          seededTeams = seedFromPoolStandings(poolStandings, bracket.teams_advancing, order, advancePerPool)
        }
      }
    }
  } else if (bracket.seeding_method === 'pool_results_flat') {
    // Cross-pool flat ranking: count only pool-play games, rank all teams together,
    // then apply the tier offset so Tier2 (seed_from=9) picks teams 9–14.
    const { standings: poolOnlyStandings, ptsMethod, volleyballMode } = await computeStandings(db, leagueId, org.id, 'pool_only')
    const hasPoolData = poolOnlyStandings.some((t) => t.wins > 0 || t.losses > 0 || t.ties > 0)
    // If no pool-play game data exists (no pool_id set on games, or no confirmed results),
    // fall back to full-season standings so seeding is at least deterministic.
    const { standings: flatStandings } = hasPoolData
      ? { standings: poolOnlyStandings }
      : await computeStandings(db, leagueId, org.id, 'regular_only')
    const standings = eligible(flatStandings)
    const sortedStandings = seedFromStandings(standings, standings.length, ptsMethod, volleyballMode)
    const sliced = sortedStandings.slice(seedOffset, seedOffset + bracket.teams_advancing)
    seededTeams = sliced.map((t, i) => ({ ...t, seed: i + 1 }))
    if (!hasPoolData) {
      console.warn('[seedBracket] pool_results_flat: no pool-play game data found; falling back to full-season standings. Ensure pool games have pool_id set and results are confirmed.')
    }
  }

  // Apply seed overrides
  if (seedOverrides && Object.keys(seedOverrides).length > 0) {
    const overrideMap = new Map(Object.entries(seedOverrides).map(([seed, teamId]) => [Number(seed), teamId]))
    const finalSeeds: (TeamStanding | undefined)[] = new Array(seededTeams.length)
    const usedIds = new Set<string>()
    for (const [seed, teamId] of overrideMap) {
      const team = seededTeams.find((t) => t.teamId === teamId)
      if (team && seed >= 1 && seed <= seededTeams.length) {
        finalSeeds[seed - 1] = { ...team, seed }
        usedIds.add(teamId)
      }
    }
    let freeSlot = 0
    for (const team of seededTeams) {
      if (!usedIds.has(team.teamId)) {
        while (finalSeeds[freeSlot] !== undefined) freeSlot++
        finalSeeds[freeSlot] = { ...team, seed: freeSlot + 1 }
        usedIds.add(team.teamId)
      }
    }
    seededTeams = (finalSeeds.filter(Boolean) as TeamStanding[]).map((t, i) => ({ ...t, seed: i + 1 }))
  }

  // Generate the bracket structure — must match the spec used during scaffold.
  // Inflow receivers (flexible brackets Phase 2) rebuild with the inflow shape.
  const seedInflowCtx = await getInflowContext(db, bracketId)
  const spec = seedInflowCtx
    ? inflowSpecFromContext(seedInflowCtx, bracket.third_place_game)
    : bracket.bracket_type === 'all_play'
      ? (bracket.teams_advancing === 14 ? generate14TeamAllPlaySpec() : generate6TeamBracketSpec(bracket.third_place_game))
      : bracket.bracket_type === 'double_elimination'
        ? generateDoubleEliminationSpec(bracket.teams_advancing)
        : generateSingleEliminationSpec(bracket.teams_advancing, bracket.third_place_game)

  const seedMap = new Map(seededTeams.map((t) => [t.seed!, t.teamId]))

  // Preserve any schedule dates from scaffold matches

  const { data: existingMatches } = await db
    .from('bracket_matches')
    .select('round_number, match_number, scheduled_at, court, notes')
    .eq('bracket_id', bracketId)
  const scheduleMap = new Map<string, { scheduled_at: string | null; court: string | null; notes: string | null }>()
  for (const m of existingMatches ?? []) {
    scheduleMap.set(`${m.round_number}:${m.match_number}`, { scheduled_at: m.scheduled_at, court: m.court, notes: m.notes })
  }

  // Delete existing matches (clearing inbound cross-bracket routes first —
  // the self-FKs have no ON DELETE clause)
  await clearInboundRoutes(db, bracketId)
  await db.from('bracket_matches').delete().eq('bracket_id', bracketId)

  const allMatchSpecs = [
    ...spec.matches,
    ...(spec.thirdPlaceMatch ? [spec.thirdPlaceMatch] : []),
  ]


  const { data: insertedMatches, error: insertError } = await db
    .from('bracket_matches')
    .insert(allMatchSpecs.map((m: BracketMatchSpec) => {
      const prev = scheduleMap.get(`${m.roundNumber}:${m.matchNumber}`)
      // Only WB R1 matches get seeded teams; all other matches start empty
      const isWbFirstRound = m.team1Seed !== null || m.team2Seed !== null
      return {
        organization_id: org.id,
        bracket_id: bracketId,
        round_number: m.roundNumber,
        match_number: m.matchNumber,
        team1_id: m.team1Seed ? (seedMap.get(m.team1Seed) ?? null) : null,
        team2_id: m.isBye ? null : (m.team2Seed ? (seedMap.get(m.team2Seed) ?? null) : null),
        // Preserve "Best Loser" label on the wild card slot — it stays empty until advanceBestLoser() runs
        team1_label: (spec.bestLoserSlot?.roundNumber === m.roundNumber && spec.bestLoserSlot?.matchNumber === m.matchNumber && spec.bestLoserSlot?.slot === 1) ? 'Best Loser' : null,
        team2_label: (spec.bestLoserSlot?.roundNumber === m.roundNumber && spec.bestLoserSlot?.matchNumber === m.matchNumber && spec.bestLoserSlot?.slot === 2) ? 'Best Loser' : null,
        // Store global seed so the bracket view shows the overall rank (e.g. 9 not 1 for Tier 2)
        team1_seed: m.team1Seed ? m.team1Seed + seedOffset : null,
        team2_seed: m.isBye ? null : (m.team2Seed ? m.team2Seed + seedOffset : null),
        is_bye: m.isBye,
        status: m.isBye ? 'bye' : (isWbFirstRound && m.team1Seed && (m.team2Seed || m.isBye) ? 'ready' : 'pending'),
        scheduled_at: prev?.scheduled_at ?? null,
        court: prev?.court ?? null,
        notes: prev?.notes ?? null,
      }
    }))
    .select('id, round_number, match_number')

  if (insertError) return { error: insertError.message }

  // Build lookup
  const matchIdLookup = new Map<string, string>()
  for (const m of (insertedMatches ?? [])) {
    matchIdLookup.set(`${m.round_number}:${m.match_number}`, m.id)
  }

  await wireMatchReferences(db, allMatchSpecs, matchIdLookup)

  // Restore cross-tier drop-down routes in both directions before byes
  // auto-advance (a bye's loser route must exist when advanceWinner runs).
  await wireLeagueTierInflows(db, org.id, leagueId)

  // Auto-advance byes
  for (const m of allMatchSpecs.filter((m: BracketMatchSpec) => m.isBye)) {
    const matchId = matchIdLookup.get(`${m.roundNumber}:${m.matchNumber}`)
    if (!matchId || !m.team1Seed) continue
    const winnerId = seedMap.get(m.team1Seed)
    if (!winnerId) continue
    await advanceWinner(db, org.id, bracketId, matchId, winnerId)
  }


  await db.from('brackets').update({ status: 'seeding' }).eq('id', bracketId)

  revalidatePath(`/admin/events/${leagueId}/bracket`)
  revalidatePath('/events/[slug]', 'page')
  return {
    error: null,
    // Diagnostic: ordered list of seeded teams so the admin can compare against standings
    seededOrder: seededTeams.map((t) => ({ seed: (t.seed ?? 0) + seedOffset, name: t.teamName, wins: t.wins, losses: t.losses, ties: t.ties, setWins: t.setWins ?? 0 })),
  }
}

// ── wireMatchReferences (shared by scaffold + seed) ───────────────────────────
// Sets winner_to_match_id and loser_to_match_id on all matches after insertion.

async function wireMatchReferences(
  db: ReturnType<typeof createServiceRoleClient>,
  allMatchSpecs: BracketMatchSpec[],
  matchIdLookup: Map<string, string>
) {
  // Winner references
  const winnerUpdates = allMatchSpecs
    .filter((m) => m.winnerToRoundNumber !== null && m.winnerToMatchNumber !== null)
    .map((m) => {
      const toId = matchIdLookup.get(`${m.winnerToRoundNumber}:${m.winnerToMatchNumber}`)
      const thisId = matchIdLookup.get(`${m.roundNumber}:${m.matchNumber}`)
      if (!toId || !thisId) return null
      return { id: thisId, winner_to_match_id: toId, winner_to_slot: m.winnerToSlot }
    })
    .filter(Boolean)

  for (const upd of winnerUpdates) {
    if (!upd) continue

    await db.from('bracket_matches')
      .update({ winner_to_match_id: upd.winner_to_match_id, winner_to_slot: upd.winner_to_slot })
      .eq('id', upd.id)
  }

  // Loser references (double elimination)
  const loserUpdates = allMatchSpecs
    .filter((m) => m.loserToRoundNumber !== null && m.loserToMatchNumber !== null)
    .map((m) => {
      const toId = matchIdLookup.get(`${m.loserToRoundNumber}:${m.loserToMatchNumber}`)
      const thisId = matchIdLookup.get(`${m.roundNumber}:${m.matchNumber}`)
      if (!toId || !thisId) return null
      return { id: thisId, loser_to_match_id: toId, loser_to_slot: m.loserToSlot }
    })
    .filter(Boolean)

  for (const upd of loserUpdates) {
    if (!upd) continue

    await db.from('bracket_matches')
      .update({ loser_to_match_id: upd.loser_to_match_id, loser_to_slot: upd.loser_to_slot })
      .eq('id', upd.id)
  }
}

// ── publishBracket ────────────────────────────────────────────────────────────

export async function publishBracket(bracketId: string, leagueId: string) {
  const org = await getOrgAndRequireAdmin({ league: leagueId, bracket: bracketId })
  const db = createServiceRoleClient()


  const { error } = await db.from('brackets')
    .update({ status: 'active', published_at: new Date().toISOString() })
    .eq('id', bracketId)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${leagueId}/bracket`)
  revalidatePath('/events/[slug]', 'page')
  return { error: null }
}

// ── unpublishBracket ──────────────────────────────────────────────────────────

/**
 * Hide a published bracket from the public schedule and Bracket tab without
 * deleting it. Clears published_at and reverts status to a draft state
 * (scaffold if still unseeded, otherwise seeding). Seeding/matches are kept.
 */
export async function unpublishBracket(bracketId: string, leagueId: string) {
  const org = await getOrgAndRequireAdmin({ league: leagueId, bracket: bracketId })
  const db = createServiceRoleClient()

  // Revert to 'scaffold' when no match has a real team yet, else 'seeding'.

  const { data: seededMatch } = await db.from('bracket_matches')
    .select('id')
    .eq('bracket_id', bracketId)
    .eq('organization_id', org.id)
    .or('team1_id.not.is.null,team2_id.not.is.null')
    .limit(1)
    .maybeSingle()
  const revertStatus = seededMatch ? 'seeding' : 'scaffold'


  const { error } = await db.from('brackets')
    .update({ status: revertStatus, published_at: null })
    .eq('id', bracketId)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${leagueId}/bracket`)
  revalidatePath('/events/[slug]', 'page')
  return { error: null }
}

// ── deleteBracket ─────────────────────────────────────────────────────────────

export async function deleteBracket(bracketId: string, leagueId: string) {
  const org = await getOrgAndRequireAdmin({ league: leagueId, bracket: bracketId })
  const db = createServiceRoleClient()

  // Clear routes other brackets point at these matches (self-FKs, no ON DELETE)
  await clearInboundRoutes(db, bracketId)

  await db.from('bracket_matches').delete().eq('bracket_id', bracketId).eq('organization_id', org.id)

  await db.from('brackets').delete().eq('id', bracketId).eq('organization_id', org.id)

  revalidatePath(`/admin/events/${leagueId}/bracket`)
  return { error: null }
}

// ── advanceWinner (internal + exported for scores hook) ───────────────────────

// ── advanceLoser (double elimination — routes loser to LB) ────────────────────

// ── recordBracketScore ────────────────────────────────────────────────────────
// Called directly from admin score entry for bracket matches.

const bracketScoreSchema = z.object({
  matchId: z.string().uuid(),
  bracketId: z.string().uuid(),
  leagueId: z.string().uuid(),
  score1: z.coerce.number().int().min(0),
  score2: z.coerce.number().int().min(0),
  sets: z.array(z.object({ s1: z.number().int().min(0), s2: z.number().int().min(0) })).optional(),
})

export async function recordBracketScore(input: z.infer<typeof bracketScoreSchema>) {
  const parsed = bracketScoreSchema.safeParse(input)
  if (!parsed.success) return { error: 'Invalid input' }

  const org = await getCurrentOrg(await headers())
  const db = createServiceRoleClient()
  const d = parsed.data

  if (d.score1 === d.score2) return { error: 'Bracket matches cannot end in a tie' }

  // Org admins, this event's organisers and its scorekeepers (playoff night).
  const { data: bracketRow } = await db
    .from('brackets').select('league_id')
    .eq('id', d.bracketId).eq('organization_id', org.id).maybeSingle()
  if (!bracketRow) return { error: 'Match not found' }
  const scorer = await requireScoringRole(org.id, bracketRow.league_id ?? null)
  if ('error' in scorer) return { error: scorer.error }

  const winnerSlot = d.score1 > d.score2 ? 1 : 2


  const { data: match } = await db
    .from('bracket_matches')
    .select('team1_id, team2_id, status, score1, score2, team1:teams!bracket_matches_team1_id_fkey(name), team2:teams!bracket_matches_team2_id_fkey(name)')
    .eq('id', d.matchId)
    .eq('bracket_id', d.bracketId)
    .eq('organization_id', org.id)
    .single()

  if (!match) return { error: 'Match not found' }
  // The winner has already moved on through the bracket — changing it is an
  // organiser's call (they can clear the result first).
  if (scorer.role === 'scorekeeper' && match.status === 'completed') {
    return { error: 'This match is already scored. Ask an organiser to change it.' }
  }

  const winnerTeamId = winnerSlot === 1 ? match.team1_id : match.team2_id
  const loserTeamId = winnerSlot === 1 ? match.team2_id : match.team1_id
  if (!winnerTeamId) return { error: 'Teams not yet determined for this match' }


  const { error: updateError } = await db.from('bracket_matches')
    .update({
      score1: d.score1,
      score2: d.score2,
      sets: d.sets ?? null,
      winner_team_id: winnerTeamId,
      status: 'completed',
      scored_by: scorer.userId,
      scored_at: new Date().toISOString(),
    })
    .eq('id', d.matchId)

  if (updateError) return { error: updateError.message }

  const wasScored = match.status === 'completed' && match.score1 !== null
  const teamName = (t: unknown) => ((Array.isArray(t) ? t[0] : t) as { name?: string } | null)?.name ?? 'TBD'
  await recordAuditLog({
    orgId: org.id,
    actorUserId: scorer.userId,
    actorLabel: scorer.email,
    action: wasScored ? 'score.changed' : 'score.entered',
    targetType: 'bracket_match',
    targetId: d.matchId,
    targetLabel: `${teamName(match.team1)} vs ${teamName(match.team2)} (playoff)`,
    metadata: {
      league_id: d.leagueId,
      score: `${d.score1}–${d.score2}`,
      scorer_role: scorer.role,
      ...(wasScored ? { previous: `${match.score1}–${match.score2}` } : {}),
    },
  })

  await advanceWinner(db, org.id, d.bracketId, d.matchId, winnerTeamId)
  if (loserTeamId) {
    await advanceLoser(db, org.id, d.bracketId, d.matchId, loserTeamId)
  }
  // First result for this match: the teams' night alert (held until their last result today).
  if (match.status !== 'completed') after(() => sendBracketResultAlerts(db, org.id, d.matchId))

  revalidatePath(`/admin/events/${d.leagueId}/bracket`)
  revalidatePath('/events/[slug]', 'page')
  return { error: null }
}

// ── updateMatchSchedule ───────────────────────────────────────────────────────

export async function updateMatchSchedule(input: {
  matchId: string; leagueId: string; scheduledAt?: string; court?: string; notes?: string
}) {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, match: input.matchId })
  const db = createServiceRoleClient()


  const { error } = await db.from('bracket_matches')
    .update({
      scheduled_at: input.scheduledAt || null,
      court: input.court || null,
      notes: input.notes || null,
    })
    .eq('id', input.matchId)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  revalidatePath('/events/[slug]', 'page')
  return { error: null }
}

/**
 * Set where a match's winner and loser advance to — including a match in a
 * *different* bracket (e.g. a Gold quarterfinal loser dropping into a Silver
 * match). The runtime (advanceWinner / advanceLoser) already follows these
 * ids across brackets, so this is a thin editor over the routing columns.
 *
 * Pass a null match id to clear that route (winner = champion / loser =
 * eliminated). Slots default to 1 when a target is given without one.
 */
export async function updateMatchRouting(input: {
  matchId: string
  leagueId: string
  winnerToMatchId: string | null
  winnerToSlot: 1 | 2 | null
  loserToMatchId: string | null
  loserToSlot: 1 | 2 | null
}) {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, match: [input.matchId, input.winnerToMatchId, input.loserToMatchId] })
  const db = createServiceRoleClient()

  const targetIds = [input.winnerToMatchId, input.loserToMatchId].filter(Boolean) as string[]

  // A match cannot route into itself (would create an advancement loop).
  if (targetIds.includes(input.matchId)) {
    return { error: 'A match cannot advance into itself.' }
  }

  // Every routing target must be a bracket match owned by this org.
  if (targetIds.length > 0) {

    const { data: targets } = await db
      .from('bracket_matches')
      .select('id')
      .in('id', targetIds)
      .eq('organization_id', org.id)
    const found = new Set((targets ?? []).map((t: { id: string }) => t.id))
    if (targetIds.some((id) => !found.has(id))) {
      return { error: 'One or more routing targets could not be found.' }
    }

    // One route per slot: a second route into a slot makes the later result
    // overwrite the earlier team (two QF winners → one semi-final slot).
    const { data: feeding } = await db
      .from('bracket_matches')
      .select('id, winner_to_match_id, winner_to_slot, loser_to_match_id, loser_to_slot')
      .eq('organization_id', org.id)
      .or(`winner_to_match_id.in.(${targetIds.join(',')}),loser_to_match_id.in.(${targetIds.join(',')})`)
    const others = (feeding ?? []).map((m) => ({
      id: m.id, winnerToMatchId: m.winner_to_match_id, winnerToSlot: m.winner_to_slot,
      loserToMatchId: m.loser_to_match_id, loserToSlot: m.loser_to_slot,
    }))
    const clash = routingClash(others, {
      id: input.matchId,
      winnerToMatchId: input.winnerToMatchId, winnerToSlot: input.winnerToSlot ?? 1,
      loserToMatchId: input.loserToMatchId, loserToSlot: input.loserToSlot ?? 1,
    })
    if (clash) {
      return {
        error: clash.feederId
          ? `Slot ${clash.slot} of that match already gets a team from another match. Pick slot ${clash.slot === 1 ? 2 : 1}, or change the other match's routing first.`
          : `The winner and loser can't go into the same slot.`,
      }
    }
  }


  const { error } = await db.from('bracket_matches')
    .update({
      winner_to_match_id: input.winnerToMatchId,
      winner_to_slot: input.winnerToMatchId ? (input.winnerToSlot ?? 1) : null,
      loser_to_match_id: input.loserToMatchId,
      loser_to_slot: input.loserToMatchId ? (input.loserToSlot ?? 1) : null,
    })
    .eq('id', input.matchId)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  revalidatePath('/events/[slug]', 'page')
  return { error: null }
}

/**
 * Delay all of today's remaining (unplayed) playoff matches forward by N minutes.
 * Shifts bracket matches across all of the league's brackets that are scheduled
 * on or after the start of the current local day and aren't completed/byes.
 * Independent from the regular-schedule delay.
 */
export async function delayRemainingBracketMatches(input: {
  leagueId: string
  minutes: number
  notify?: boolean
}): Promise<{ error: string | null; count: number; sample?: { from: string; to: string } }> {
  if (!input.leagueId || !input.minutes || input.minutes === 0) {
    return { error: 'Invalid input', count: 0 }
  }
  const org = await getOrgAndRequireAdmin({ league: input.leagueId })
  const db = createServiceRoleClient()

  // Org timezone → start of today UTC bound

  const { data: branding } = await db
    .from('org_branding').select('timezone').eq('organization_id', org.id).single()
  const timezone = branding?.timezone ?? 'America/Toronto'
  const todayLocal = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date())
  const startOfTodayUtc = parseLocalToUtc(todayLocal, '00:00', timezone)

  // All brackets for this league

  const { data: brackets } = await db
    .from('brackets').select('id').eq('league_id', input.leagueId).eq('organization_id', org.id)
  const bracketIds = (brackets ?? []).map((b: { id: string }) => b.id)
  if (bracketIds.length === 0) return { error: null, count: 0 }

  // Today's remaining, unplayed matches with a scheduled time

  const { data: matches, error: fetchError } = await db
    .from('bracket_matches')
    .select('id, scheduled_at, team1_id, team2_id, court')
    .in('bracket_id', bracketIds)
    .eq('organization_id', org.id)
    .not('scheduled_at', 'is', null)
    .gte('scheduled_at', startOfTodayUtc)
    .not('status', 'in', '(completed,bye)')
    .order('scheduled_at', { ascending: true })

  if (fetchError) return { error: fetchError.message, count: 0 }
  if (!matches || matches.length === 0) return { error: null, count: 0 }

  const shiftMs = input.minutes * 60 * 1000
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updates = (matches as any[]).map(m =>

    db.from('bracket_matches')
      .update({ scheduled_at: new Date(new Date(m.scheduled_at).getTime() + shiftMs).toISOString() })
      .eq('id', m.id).eq('organization_id', org.id)
  )
  const results = await Promise.all(updates)
  const firstError = results.find(r => r.error)
  if (firstError?.error) return { error: firstError.error.message, count: 0 }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const earliest = (matches as any[])[0]
  const oldT = formatGameTime(earliest.scheduled_at, timezone).time
  const newT = formatGameTime(new Date(new Date(earliest.scheduled_at).getTime() + shiftMs).toISOString(), timezone).time

  // Notify affected teams of their new times (org timezone)
  if (input.notify) {

    const { data: leagueRow } = await db
      .from('leagues').select('name').eq('id', input.leagueId).single()
    await notifyScheduleDelay({
      orgId: org.id,
      leagueName: leagueRow?.name ?? '',
      minutes: input.minutes,
      timezone,
      kind: 'match',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      entries: (matches as any[]).map((m: any) => ({
        teamIds: [m.team1_id, m.team2_id].filter(Boolean) as string[],
        newIso: new Date(new Date(m.scheduled_at).getTime() + shiftMs).toISOString(),
        court: m.court ?? null,
      })),
    }).catch((e) => console.error('[delayRemainingBracketMatches] notify error:', e))
  }

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  revalidatePath('/events/[slug]', 'page')
  return { error: null, count: (matches as unknown[]).length, sample: { from: oldT, to: newT } }
}

// ── overrideBracketSlot ───────────────────────────────────────────────────────
// Force-assigns (or clears) a team in a specific slot of a bracket match.
// Blocked if the match already has a score recorded.

export async function overrideBracketSlot(input: {
  matchId: string
  bracketId: string
  leagueId: string
  slot: 1 | 2
  teamId: string | null
}) {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, bracket: input.bracketId, match: input.matchId, team: input.teamId })
  const db = createServiceRoleClient()


  const { data: match } = await db
    .from('bracket_matches')
    .select('id, status, team1_id, team2_id, round_number')
    .eq('id', input.matchId)
    .eq('bracket_id', input.bracketId)
    .eq('organization_id', org.id)
    .single()

  if (!match) return { error: 'Match not found' }
  if (match.status === 'completed') return { error: 'Cannot change teams in a completed match' }

  // A team can only be in one match per round — e.g. a finalist can't also be
  // seated in the third-place match (how one team once took silver AND bronze).
  if (input.teamId) {
    const { data: roundMatches } = await db
      .from('bracket_matches')
      .select('id, round_number, team1_id, team2_id')
      .eq('bracket_id', input.bracketId)
      .eq('round_number', match.round_number)
    const clash = sameRoundConflict(
      (roundMatches ?? []).map((m) => ({ id: m.id, roundNumber: m.round_number, team1Id: m.team1_id, team2Id: m.team2_id })),
      { id: match.id, roundNumber: match.round_number },
      input.teamId,
    )
    if (clash) {
      const { data: team } = await db.from('teams').select('name').eq('id', input.teamId).maybeSingle()
      return { error: `${team?.name ?? 'That team'} is already in another match of this round.` }
    }
  }

  const updateField = input.slot === 1 ? 'team1_id' : 'team2_id'
  const otherField = input.slot === 1 ? 'team2_id' : 'team1_id'
  const otherTeamId = match[otherField]

  const newStatus = input.teamId && otherTeamId ? 'ready' : 'pending'


  const { error } = await db.from('bracket_matches')
    .update({ [updateField]: input.teamId, status: newStatus } as TablesUpdate<'bracket_matches'>)
    .eq('id', input.matchId)

  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  return { error: null }
}

// ── swapBracketTeams ──────────────────────────────────────────────────────────
// Swaps two team slots (potentially across different matches) within a bracket.
// Blocked if either match has a score recorded.

export async function swapBracketTeams(input: {
  bracketId: string
  leagueId: string
  slotA: { matchId: string; slot: 1 | 2 }
  slotB: { matchId: string; slot: 1 | 2 }
}) {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, bracket: input.bracketId, match: [input.slotA.matchId, input.slotB.matchId] })
  const db = createServiceRoleClient()

  const matchIds = [input.slotA.matchId, input.slotB.matchId]


  const { data: matches } = await db
    .from('bracket_matches')
    .select('id, status, team1_id, team2_id, team1_seed, team2_seed')
    .in('id', matchIds)
    .eq('bracket_id', input.bracketId)
    .eq('organization_id', org.id)

  if (!matches || matches.length !== 2) return { error: 'Matches not found' }

  type MatchRow = { id: string; status: string; team1_id: string | null; team2_id: string | null; team1_seed: number | null; team2_seed: number | null }
  const typedMatches = matches as MatchRow[]

  if (typedMatches.some((m) => m.status === 'completed')) {
    return { error: 'Cannot swap teams — one or both matches already have scores recorded' }
  }

  const matchMap = new Map(typedMatches.map((m) => [m.id, m]))
  const matchA = matchMap.get(input.slotA.matchId)
  const matchB = matchMap.get(input.slotB.matchId)
  if (!matchA || !matchB) return { error: 'Matches not found' }

  const teamA = input.slotA.slot === 1 ? matchA.team1_id : matchA.team2_id
  const teamB = input.slotB.slot === 1 ? matchB.team1_id : matchB.team2_id
  const seedA = input.slotA.slot === 1 ? matchA.team1_seed : matchA.team2_seed
  const seedB = input.slotB.slot === 1 ? matchB.team1_seed : matchB.team2_seed

  const fieldA = input.slotA.slot === 1 ? 'team1_id' : 'team2_id'
  const fieldB = input.slotB.slot === 1 ? 'team1_id' : 'team2_id'
  const seedFieldA = input.slotA.slot === 1 ? 'team1_seed' : 'team2_seed'
  const seedFieldB = input.slotB.slot === 1 ? 'team1_seed' : 'team2_seed'

  const otherA = input.slotA.slot === 1 ? matchA.team2_id : matchA.team1_id
  const otherB = input.slotB.slot === 1 ? matchB.team2_id : matchB.team1_id
  const statusA = teamB && otherA ? 'ready' : 'pending'
  const statusB = teamA && otherB ? 'ready' : 'pending'


  await db.from('bracket_matches')
    .update({ [fieldA]: teamB, [seedFieldA]: seedB, status: statusA } as TablesUpdate<'bracket_matches'>)
    .eq('id', input.slotA.matchId)


  await db.from('bracket_matches')
    .update({ [fieldB]: teamA, [seedFieldB]: seedA, status: statusB } as TablesUpdate<'bracket_matches'>)
    .eq('id', input.slotB.matchId)

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  return { error: null }
}

// ── reverseBracketAdvancement (called by adminClearScore) ────────────────────
// Undoes what advanceBracketFromScore did: clears winner/loser from downstream
// matches and resets the current match back to 'ready'.
// Returns an error string if a downstream match has already been played.

// ── clearBracketSeeding ───────────────────────────────────────────────────────
// Nulls all team slots across every match in a bracket and resets all matches
// to 'pending'. Court/time/notes are preserved. Blocked if any match has a
// score (admin must clear scores first).

export async function clearBracketSeeding(bracketId: string, leagueId: string) {
  const org = await getOrgAndRequireAdmin({ league: leagueId, bracket: bracketId })
  const db = createServiceRoleClient()


  const { data: matches } = await db
    .from('bracket_matches')
    .select('id, status, is_bye')
    .eq('bracket_id', bracketId)
    .eq('organization_id', org.id)

  if (!matches) return { error: 'Bracket not found' }

  const hasScores = (matches as { status: string }[]).some((m) => m.status === 'completed')
  if (hasScores) return { error: 'Cannot clear seeding while matches have scores recorded. Clear all scores first.' }


  const { error } = await db
    .from('bracket_matches')
    .update({
      team1_id: null,
      team2_id: null,
      team1_seed: null,
      team2_seed: null,
      team1_label: null,
      team2_label: null,
      winner_team_id: null,
      score1: null,
      score2: null,
      status: 'pending',
    })
    .eq('bracket_id', bracketId)
    .eq('organization_id', org.id)
    .eq('is_bye', false)

  if (error) return { error: error.message }

  // Reset bracket status back to scaffold so it can be re-seeded

  await db
    .from('brackets')
    .update({ status: 'scaffold' })
    .eq('id', bracketId)
    .eq('organization_id', org.id)

  revalidatePath(`/admin/events/${leagueId}/bracket`)
  return { error: null }
}

// ── advanceBestLoser ─────────────────────────────────────────────────────────
// Used in all-play brackets after all first-round matches are complete.
// Ranks the losers by: bracket match score margin → set wins → point differential →
// total points scored → pool/regular-season wins → head-to-head wins.
// Places the top-ranked loser into the designated best-loser slot per the bracket spec.

export type BestLoserCandidate = {
  teamId: string
  teamName: string
  // Bracket first-round stats — primary tiebreaker
  qfSetWins: number
  qfPointDiff: number
  qfPointsFor: number
  // League / pool-play stats — secondary tiebreaker
  wins: number
  setWins: number
  pointDiff: number
  pointsFor: number
  h2hWins: number
}

export async function advanceBestLoser(bracketId: string, leagueId: string): Promise<{
  error: string | null
  advanced?: { teamId: string; teamName: string }
  candidates?: BestLoserCandidate[]
}> {
  const org = await getOrgAndRequireAdmin({ league: leagueId, bracket: bracketId })
  const db = createServiceRoleClient()

  // Load bracket + all matches

  const { data: bracket } = await db
    .from('brackets')
    .select('id, league_id, teams_advancing, bracket_type, third_place_game')
    .eq('id', bracketId)
    .eq('organization_id', org.id)
    .single()

  if (!bracket) return { error: 'Bracket not found' }

  // Support all_play brackets (6 or 14 teams) and legacy 6-team single_elimination
  const isAllPlay = bracket.bracket_type === 'all_play'
  const isLegacy6 = bracket.teams_advancing === 6 && bracket.bracket_type === 'single_elimination'
  if (!isAllPlay && !isLegacy6) {
    return { error: 'Best loser advancement only applies to all-play brackets' }
  }
  if (isAllPlay && bracket.teams_advancing !== 6 && bracket.teams_advancing !== 14) {
    return { error: 'All-play best loser is only supported for 6 or 14 team brackets' }
  }

  // Get the spec to find the best loser target slot (thirdPlaceGame doesn't affect bestLoserSlot)
  const spec = bracket.teams_advancing === 14 ? generate14TeamAllPlaySpec() : generate6TeamBracketSpec(bracket.third_place_game)
  const { bestLoserSlot } = spec
  if (!bestLoserSlot) return { error: 'Bracket spec has no best loser slot defined' }


  const { data: allMatches } = await db
    .from('bracket_matches')
    .select('id, round_number, match_number, team1_id, team2_id, winner_team_id, status, score1, score2, sets')
    .eq('bracket_id', bracketId)
    .eq('organization_id', org.id)

  type SetScore = { s1: number; s2: number }
  type MatchRow = { id: string; round_number: number; match_number: number; team1_id: string | null; team2_id: string | null; winner_team_id: string | null; status: string; score1: number | null; score2: number | null; sets: SetScore[] | null }
  const matches = (allMatches ?? []) as MatchRow[]

  // R1 = the round with the highest round_number (all teams play)
  const maxRound = Math.max(...matches.map((m) => m.round_number))
  const r1Matches = matches.filter((m) => m.round_number === maxRound)
  const expectedR1Count = bracket.teams_advancing === 14 ? 7 : 3

  if (r1Matches.length !== expectedR1Count) return { error: 'First round matches not found' }
  if (r1Matches.some((m) => m.status !== 'completed')) return { error: 'All first-round matches must be completed before determining the best loser' }

  // Find the target match for the best loser using the spec
  const targetMatch = matches.find((m) => m.round_number === bestLoserSlot.roundNumber && m.match_number === bestLoserSlot.matchNumber)
  if (!targetMatch) return { error: 'Best loser target match not found' }
  const alreadyFilled = bestLoserSlot.slot === 1 ? targetMatch.team1_id : targetMatch.team2_id
  if (alreadyFilled) return { error: 'Best loser has already been determined' }

  // Collect the losers from all R1 matches
  const loserIds: string[] = []
  for (const m of r1Matches) {
    if (!m.winner_team_id || !m.team1_id || !m.team2_id) return { error: 'Match result incomplete' }
    const loserId = m.winner_team_id === m.team1_id ? m.team2_id : m.team1_id
    loserIds.push(loserId)
  }

  // Load team names

  const { data: teamRows } = await db
    .from('teams')
    .select('id, name')
    .in('id', loserIds)
    .eq('organization_id', org.id)

  type TeamRow = { id: string; name: string }
  const teamMap = new Map<string, string>(((teamRows ?? []) as TeamRow[]).map((t) => [t.id, t.name]))

  // Fetch all confirmed regular-season and pool-play game results for the league

  const resultRows = await getLeagueConfirmedResults(db, org.id, bracket.league_id)

  type ResultRow = {
    home_score: number | null
    away_score: number | null
    sets: SetScore[] | null
    status: string
    game: { home_team_id: string; away_team_id: string; status: string } | { home_team_id: string; away_team_id: string; status: string }[] | null
  }
  const results = (resultRows ?? []) as ResultRow[]

  const loserSet = new Set(loserIds)

  // Initialise stats record
  const stats: Record<string, BestLoserCandidate> = {}
  for (const id of loserIds) {
    stats[id] = { teamId: id, teamName: teamMap.get(id) ?? id, qfSetWins: 0, qfPointDiff: 0, qfPointsFor: 0, wins: 0, setWins: 0, pointDiff: 0, pointsFor: 0, h2hWins: 0 }
  }

  // ── Primary: quarterfinal (bracket first-round) stats ───────────────────────
  for (const m of r1Matches) {
    const s1 = m.score1 ?? 0
    const s2 = m.score2 ?? 0
    const loserId = m.winner_team_id === m.team1_id ? m.team2_id! : m.team1_id!
    if (!stats[loserId]) continue
    const isTeam1 = loserId === m.team1_id
    const myScore = isTeam1 ? s1 : s2
    const theirScore = isTeam1 ? s2 : s1
    stats[loserId].qfPointsFor += myScore
    stats[loserId].qfPointDiff += myScore - theirScore
    if (m.sets && Array.isArray(m.sets)) {
      for (const set of m.sets as SetScore[]) {
        stats[loserId].qfSetWins += isTeam1 ? (set.s1 > set.s2 ? 1 : 0) : (set.s2 > set.s1 ? 1 : 0)
      }
    }
  }

  // ── Secondary: league / pool-play game stats ────────────────────────────────
  for (const r of results) {
    const game = Array.isArray(r.game) ? r.game[0] : r.game
    if (!game || game.status !== 'completed') continue
    const ht = game.home_team_id
    const at = game.away_team_id
    const hScore = r.home_score ?? 0
    const aScore = r.away_score ?? 0

    for (const id of [ht, at]) {
      if (!loserSet.has(id)) continue
      const isHome = id === ht
      const myScore = isHome ? hScore : aScore
      const theirScore = isHome ? aScore : hScore
      stats[id].pointsFor += myScore
      stats[id].pointDiff += myScore - theirScore
      if (myScore > theirScore) stats[id].wins++
    }

    if (r.sets && Array.isArray(r.sets)) {
      for (const set of r.sets as SetScore[]) {
        if (loserSet.has(ht)) stats[ht].setWins += set.s1 > set.s2 ? 1 : 0
        if (loserSet.has(at)) stats[at].setWins += set.s2 > set.s1 ? 1 : 0
      }
    }

    // Head-to-head: only games between the 3 losers
    if (loserSet.has(ht) && loserSet.has(at)) {
      if (hScore > aScore) stats[ht].h2hWins++
      else if (aScore > hScore) stats[at].h2hWins++
    }
  }

  // Rank: QF stats first, then league/pool-play stats
  const ranked = Object.values(stats).sort((a, b) => {
    if (b.qfSetWins !== a.qfSetWins) return b.qfSetWins - a.qfSetWins
    if (b.qfPointDiff !== a.qfPointDiff) return b.qfPointDiff - a.qfPointDiff
    if (b.qfPointsFor !== a.qfPointsFor) return b.qfPointsFor - a.qfPointsFor
    if (b.wins !== a.wins) return b.wins - a.wins
    if (b.setWins !== a.setWins) return b.setWins - a.setWins
    if (b.pointDiff !== a.pointDiff) return b.pointDiff - a.pointDiff
    if (b.pointsFor !== a.pointsFor) return b.pointsFor - a.pointsFor
    return b.h2hWins - a.h2hWins
  })

  const best = ranked[0]

  // Place the best loser in the target slot defined by the spec
  const isSlot1 = bestLoserSlot.slot === 1
  const otherSlotFilled = isSlot1 ? !!targetMatch.team2_id : !!targetMatch.team1_id

  await db
    .from('bracket_matches')
    .update(isSlot1
      ? { team1_id: best.teamId, team1_label: null, status: otherSlotFilled ? 'ready' : 'pending' }
      : { team2_id: best.teamId, team2_label: null, status: otherSlotFilled ? 'ready' : 'pending' }
    )
    .eq('id', targetMatch.id)

  revalidatePath(`/admin/events/${leagueId}/bracket`)
  return { error: null, advanced: { teamId: best.teamId, teamName: best.teamName }, candidates: ranked }
}

// ── advanceBracketFromScore (called by scores.ts after confirm) ───────────────
// Public hook: checks if a confirmed game is linked to a bracket match and auto-advances.

async function loadOwnBracket(db: ReturnType<typeof createServiceRoleClient>, orgId: string, bracketId: string) {
  const { data } = await db
    .from('brackets')
    .select('id, league_id, round_names')
    .eq('id', bracketId)
    .eq('organization_id', orgId)
    .maybeSingle()
  return data
}

/** Nulls every route that points AT the given matches (any bracket, either slot type). */
async function clearRoutesInto(db: ReturnType<typeof createServiceRoleClient>, matchIds: string[]) {
  if (matchIds.length === 0) return
  await db.from('bracket_matches')
    .update({ winner_to_match_id: null, winner_to_slot: null })
    .in('winner_to_match_id', matchIds)
  await db.from('bracket_matches')
    .update({ loser_to_match_id: null, loser_to_slot: null })
    .in('loser_to_match_id', matchIds)
}

// ── addBracketMatch ───────────────────────────────────────────────────────────
// Appends one empty match to a round (next match_number). The round may be new.

export async function addBracketMatch(input: {
  bracketId: string
  leagueId: string
  roundNumber: number
}): Promise<{ error: string | null; matchId: string | null }> {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, bracket: input.bracketId })
  const db = createServiceRoleClient()

  const bracket = await loadOwnBracket(db, org.id, input.bracketId)
  if (!bracket) return { error: 'Bracket not found', matchId: null }
  if (!Number.isInteger(input.roundNumber) || input.roundNumber < 1) {
    return { error: 'Invalid round.', matchId: null }
  }

  const { data: siblings } = await db
    .from('bracket_matches')
    .select('match_number')
    .eq('bracket_id', input.bracketId)
    .eq('round_number', input.roundNumber)
    .order('match_number', { ascending: false })
    .limit(1)
  const nextNumber = ((siblings?.[0]?.match_number as number | undefined) ?? 0) + 1

  const { data: created, error } = await db.from('bracket_matches').insert({
    organization_id: org.id,
    bracket_id: input.bracketId,
    round_number: input.roundNumber,
    match_number: nextNumber,
    team1_id: null,
    team2_id: null,
    is_bye: false,
    status: 'pending',
  }).select('id').single()
  if (error || !created) return { error: error?.message ?? 'Failed to add match', matchId: null }

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  return { error: null, matchId: created.id as string }
}

// ── deleteBracketMatch ────────────────────────────────────────────────────────
// Removes one unplayed match. Routes pointing at it (from any bracket) are
// cleared first — the self-FKs have no ON DELETE.

export async function deleteBracketMatch(input: {
  matchId: string
  bracketId: string
  leagueId: string
}): Promise<{ error: string | null }> {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, bracket: input.bracketId, match: input.matchId })
  const db = createServiceRoleClient()

  const { data: match } = await db
    .from('bracket_matches')
    .select('id, status, score1, score2')
    .eq('id', input.matchId)
    .eq('bracket_id', input.bracketId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (!match) return { error: 'Match not found' }
  if (match.status === 'completed' || match.score1 !== null || match.score2 !== null) {
    return { error: 'This match has a recorded score. Clear the score first, then delete it.' }
  }

  await clearRoutesInto(db, [match.id])
  const { error } = await db.from('bracket_matches').delete().eq('id', match.id)
  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  return { error: null }
}

// ── addBracketRound ───────────────────────────────────────────────────────────
// Rounds count down: round 1 is the final, earlier rounds have higher numbers.
// The admin never sees the numbers — 'earlier' prepends a round before the
// current first, 'later' inserts one after the current last (toward the final).
// A round exists through its matches, so this creates the round's first match
// and optionally names the round.

export async function addBracketRound(input: {
  bracketId: string
  leagueId: string
  where: 'earlier' | 'later'
  matchCount: number
  name?: string
}): Promise<{ error: string | null; roundNumber: number | null }> {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, bracket: input.bracketId })
  const db = createServiceRoleClient()

  const bracket = await loadOwnBracket(db, org.id, input.bracketId)
  if (!bracket) return { error: 'Bracket not found', roundNumber: null }
  const matchCount = Math.min(64, Math.max(1, Math.round(input.matchCount)))

  const { data: existing } = await db
    .from('bracket_matches')
    .select('round_number')
    .eq('bracket_id', input.bracketId)
  const rounds = Array.from(new Set((existing ?? []).map((m) => m.round_number as number)))

  let roundNumber: number
  if (rounds.length === 0) {
    roundNumber = matchCount // engine convention: round number = matches in the round
  } else if (input.where === 'earlier') {
    roundNumber = Math.max(...rounds) + 1
  } else {
    const min = Math.min(...rounds)
    if (min <= 1) {
      // Round 1 (the internal "final") is taken — e.g. a small tier pre-lays
      // its opening round AT round 1. Round numbers are only sort keys (routes
      // are held by match id), so shift every round up by one and take the
      // freed slot. Highest round first, to dodge the
      // unique(bracket_id, round_number, match_number) constraint.
      for (const r of [...rounds].sort((a, b) => b - a)) {
        await db.from('bracket_matches')
          .update({ round_number: r + 1 })
          .eq('bracket_id', input.bracketId)
          .eq('round_number', r)
      }
      // Stored round names are keyed by round number — remap them too.
      const names = (bracket.round_names as Record<string, string> | null) ?? null
      if (names && Object.keys(names).length > 0) {
        const shifted: Record<string, string> = {}
        for (const [k, v] of Object.entries(names)) shifted[String(Number(k) + 1)] = v
        await db.from('brackets').update({ round_names: shifted }).eq('id', input.bracketId)
        bracket.round_names = shifted // keep the naming write below consistent
      }
      roundNumber = 1
    } else {
      roundNumber = min - 1
    }
  }

  const { error } = await db.from('bracket_matches').insert(
    Array.from({ length: matchCount }, (_, i) => ({
      organization_id: org.id,
      bracket_id: input.bracketId,
      round_number: roundNumber,
      match_number: i + 1,
      team1_id: null,
      team2_id: null,
      is_bye: false,
      status: 'pending',
    }))
  )
  if (error) return { error: error.message, roundNumber: null }

  if (input.name?.trim()) {
    const names = ((bracket.round_names as Record<string, string> | null) ?? {})
    names[String(roundNumber)] = input.name.trim()
    await db.from('brackets').update({ round_names: names }).eq('id', input.bracketId)
  }

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  return { error: null, roundNumber }
}

// ── deleteBracketRound ────────────────────────────────────────────────────────
// Removes a whole round. Refused if any of its matches has a recorded score.

export async function deleteBracketRound(input: {
  bracketId: string
  leagueId: string
  roundNumber: number
}): Promise<{ error: string | null }> {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, bracket: input.bracketId })
  const db = createServiceRoleClient()

  const bracket = await loadOwnBracket(db, org.id, input.bracketId)
  if (!bracket) return { error: 'Bracket not found' }

  const { data: matches } = await db
    .from('bracket_matches')
    .select('id, status, score1, score2')
    .eq('bracket_id', input.bracketId)
    .eq('round_number', input.roundNumber)
  if (!matches || matches.length === 0) return { error: 'Round not found' }
  if (matches.some((m) => m.status === 'completed' || m.score1 !== null || m.score2 !== null)) {
    return { error: 'A match in this round has a recorded score. Clear it first.' }
  }

  const ids = matches.map((m) => m.id)
  await clearRoutesInto(db, ids)
  const { error } = await db.from('bracket_matches').delete().in('id', ids)
  if (error) return { error: error.message }

  // Drop the round's stored name, if any
  const names = (bracket.round_names as Record<string, string> | null) ?? null
  if (names && names[String(input.roundNumber)]) {
    delete names[String(input.roundNumber)]
    await db.from('brackets').update({ round_names: Object.keys(names).length ? names : null }).eq('id', input.bracketId)
  }

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  return { error: null }
}

// ── renameBracketRound ────────────────────────────────────────────────────────

export async function renameBracketRound(input: {
  bracketId: string
  leagueId: string
  roundNumber: number
  name: string
}): Promise<{ error: string | null }> {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, bracket: input.bracketId })
  const db = createServiceRoleClient()

  const bracket = await loadOwnBracket(db, org.id, input.bracketId)
  if (!bracket) return { error: 'Bracket not found' }

  const names = ((bracket.round_names as Record<string, string> | null) ?? {})
  const trimmed = input.name.trim()
  if (trimmed) names[String(input.roundNumber)] = trimmed.slice(0, 60)
  else delete names[String(input.roundNumber)] // empty = back to the inferred name

  const { error } = await db.from('brackets')
    .update({ round_names: Object.keys(names).length ? names : null })
    .eq('id', input.bracketId)
  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  return { error: null }
}

// ── toggleMatchBye ────────────────────────────────────────────────────────────
// Marks an unplayed match as a bye (team 2 side) or back to a normal match.
// Setting a bye with a team seated advances that team along its winner route;
// unsetting pulls the team back out of the downstream slot if it's unplayed.

export async function toggleMatchBye(input: {
  matchId: string
  bracketId: string
  leagueId: string
  isBye: boolean
}): Promise<{ error: string | null }> {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, bracket: input.bracketId, match: input.matchId })
  const db = createServiceRoleClient()

  const { data: match } = await db
    .from('bracket_matches')
    .select('id, status, score1, score2, team1_id, team2_id, winner_to_match_id, winner_to_slot')
    .eq('id', input.matchId)
    .eq('bracket_id', input.bracketId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (!match) return { error: 'Match not found' }
  if (match.score1 !== null || match.score2 !== null) {
    return { error: 'This match has a recorded score. Clear the score first.' }
  }

  if (input.isBye) {
    const { error } = await db.from('bracket_matches')
      .update({
        is_bye: true,
        team2_id: null,
        team2_label: 'Bye',
        team2_seed: null,
        status: 'bye',
        winner_team_id: match.team1_id ?? null,
      })
      .eq('id', match.id)
    if (error) return { error: error.message }

    if (match.team1_id) {
      await advanceWinner(db, org.id, input.bracketId, match.id, match.team1_id)
    }
  } else {
    // Pull the auto-advanced team back out of the downstream slot, if that
    // match hasn't been played.
    if (match.team1_id && match.winner_to_match_id) {
      const { data: next } = await db
        .from('bracket_matches')
        .select('id, status, team1_id, team2_id')
        .eq('id', match.winner_to_match_id)
        .maybeSingle()
      if (next && next.status !== 'completed') {
        const field = match.winner_to_slot === 1 ? 'team1_id' : 'team2_id'
        if (next[field as 'team1_id' | 'team2_id'] === match.team1_id) {
          await db.from('bracket_matches')
            .update({ [field]: null, status: 'pending' } as TablesUpdate<'bracket_matches'>)
            .eq('id', next.id)
        }
      }
    }

    const { error } = await db.from('bracket_matches')
      .update({
        is_bye: false,
        team2_label: null,
        status: match.team1_id && match.team2_id ? 'ready' : 'pending',
        winner_team_id: null,
      })
      .eq('id', match.id)
    if (error) return { error: error.message }
  }

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  return { error: null }
}

// ══ Manual brackets M3: seat & advance without scores ═════════════════════════

// ── declareMatchWinner ────────────────────────────────────────────────────────
// Completes a match with NO score: a walkover, forfeit, coin toss, or simply
// "the admin says so". The winner advances along the normal routes; scores stay
// null, so the bracket shows the win without inventing a 1-0. Reversible via
// clearBracketMatchResult.

export async function declareMatchWinner(input: {
  matchId: string
  bracketId: string
  leagueId: string
  winnerTeamId: string
}): Promise<{ error: string | null }> {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, bracket: input.bracketId, match: input.matchId, team: input.winnerTeamId })
  const db = createServiceRoleClient()

  const { data: match } = await db
    .from('bracket_matches')
    .select('id, status, is_bye, score1, score2, team1_id, team2_id')
    .eq('id', input.matchId)
    .eq('bracket_id', input.bracketId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (!match) return { error: 'Match not found' }
  if (match.status === 'completed') return { error: 'This match already has a result. Clear it first.' }
  if (match.is_bye) return { error: 'Byes advance on their own.' }
  if (input.winnerTeamId !== match.team1_id && input.winnerTeamId !== match.team2_id) {
    return { error: 'The winner must be one of the teams in this match.' }
  }

  const loserTeamId = input.winnerTeamId === match.team1_id ? match.team2_id : match.team1_id

  const { data: { user } } = await (await createServerClient()).auth.getUser()
  const { error } = await db.from('bracket_matches')
    .update({ winner_team_id: input.winnerTeamId, status: 'completed', scored_by: user?.id ?? null, scored_at: new Date().toISOString() })
    .eq('id', match.id)
  if (error) return { error: error.message }

  await advanceWinner(db, org.id, input.bracketId, match.id, input.winnerTeamId)
  if (loserTeamId) {
    await advanceLoser(db, org.id, input.bracketId, match.id, loserTeamId)
  }
  after(() => sendBracketResultAlerts(db, org.id, match.id))

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  revalidatePath('/events/[slug]', 'page')
  return { error: null }
}

// ── clearBracketMatchResult ───────────────────────────────────────────────────
// Un-completes a match by id — the match-id analogue of
// reverseBracketAdvancement (which is keyed by game_id and so never covered
// matches without a scheduled game, declared winners included). Pulls the
// advanced teams back out of unplayed downstream slots, then resets the match.

export async function clearBracketMatchResult(input: {
  matchId: string
  bracketId: string
  leagueId: string
}): Promise<{ error: string | null }> {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, bracket: input.bracketId, match: input.matchId })
  const db = createServiceRoleClient()

  const { data: match } = await db
    .from('bracket_matches')
    .select('id, status, team1_id, team2_id, winner_team_id, winner_to_match_id, winner_to_slot, loser_to_match_id, loser_to_slot')
    .eq('id', input.matchId)
    .eq('bracket_id', input.bracketId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (!match) return { error: 'Match not found' }
  if (match.status !== 'completed') return { error: 'This match has no result to clear.' }

  // Block if a downstream match has already been played
  const downstreamIds = [match.winner_to_match_id, match.loser_to_match_id].filter((x): x is string => !!x)
  if (downstreamIds.length > 0) {
    const { data: downstream } = await db
      .from('bracket_matches')
      .select('id, status')
      .in('id', downstreamIds)
    if ((downstream ?? []).some((m) => m.status === 'completed')) {
      return { error: 'A later match has already been played. Clear that match first.' }
    }
  }

  // Pull the winner/loser back out of the downstream slots
  if (match.winner_to_match_id) {
    const field = match.winner_to_slot === 1 ? 'team1_id' : 'team2_id'
    await db.from('bracket_matches')
      .update({ [field]: null, status: 'pending', winner_team_id: null } as TablesUpdate<'bracket_matches'>)
      .eq('id', match.winner_to_match_id)
  }
  if (match.loser_to_match_id) {
    const field = match.loser_to_slot === 1 ? 'team1_id' : 'team2_id'
    await db.from('bracket_matches')
      .update({ [field]: null, status: 'pending' } as TablesUpdate<'bracket_matches'>)
      .eq('id', match.loser_to_match_id)
  }

  const { error } = await db.from('bracket_matches')
    .update({
      score1: null, score2: null, sets: null, winner_team_id: null, scored_by: null, scored_at: null,
      status: match.team1_id && match.team2_id ? 'ready' : 'pending',
    })
    .eq('id', match.id)
  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  revalidatePath('/events/[slug]', 'page')
  return { error: null }
}

// ── setMatchMedal ─────────────────────────────────────────────────────────────
// Marks a match as the gold or bronze medal match (null clears). Move
// semantics: assigning a medal takes it from whichever match held it — a
// bracket decides each medal exactly once (also DB-enforced by a partial
// unique index).

export async function setMatchMedal(input: {
  matchId: string
  bracketId: string
  leagueId: string
  medal: 'gold' | 'bronze' | null
}): Promise<{ error: string | null }> {
  const org = await getOrgAndRequireAdmin({ league: input.leagueId, bracket: input.bracketId, match: input.matchId })
  const db = createServiceRoleClient()

  const { data: match } = await db
    .from('bracket_matches')
    .select('id, is_bye, medal_match')
    .eq('id', input.matchId)
    .eq('bracket_id', input.bracketId)
    .eq('organization_id', org.id)
    .maybeSingle()
  if (!match) return { error: 'Match not found' }
  if (input.medal && match.is_bye) return { error: 'A bye cannot be a medal match.' }

  if (input.medal) {
    // Take the medal from any other match in this bracket first
    await db.from('bracket_matches')
      .update({ medal_match: null })
      .eq('bracket_id', input.bracketId)
      .eq('medal_match', input.medal)
      .neq('id', match.id)
  }

  const { error } = await db.from('bracket_matches')
    .update({ medal_match: input.medal })
    .eq('id', match.id)
  if (error) return { error: error.message }

  revalidatePath(`/admin/events/${input.leagueId}/bracket`)
  revalidatePath('/events/[slug]', 'page')
  return { error: null }
}
