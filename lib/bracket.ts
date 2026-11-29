/**
 * Pure bracket generation and seeding logic.
 * No DB calls — takes standings data in, returns match structures out.
 */

export type BracketType = 'single_elimination' | 'double_elimination' | 'all_play'
export type SeedingMethod = 'standings' | 'pool_results' | 'manual'

/** LB round numbers start at 100 (avoids collisions with WB round numbers ≤ bracketSize/2 ≤ 8 for 16-team) */
export const LB_ROUND_BASE = 100
/** Grand Final round number */
export const GF_ROUND = 200

/** Infer which bracket side a match belongs to from its round_number */
export function getBracketSide(roundNumber: number): 'winners' | 'losers' | 'grand_final' {
  if (roundNumber >= GF_ROUND) return 'grand_final'
  if (roundNumber >= LB_ROUND_BASE) return 'losers'
  return 'winners'
}

export interface TeamStanding {
  teamId: string
  teamName: string
  divisionId?: string | null
  poolId?: string | null
  wins: number
  losses: number
  ties: number
  pointsFor: number
  pointsAgainst: number
  setWins?: number
  setLosses?: number
  seed?: number // override
}

// Standings sort options — must match the league's standings_pts_method setting.
export type StandingsSortMethod = 'wins' | 'set_wins' | 'set_differential' | 'points_for'

function computeStandingsPts(team: TeamStanding, method: StandingsSortMethod): number {
  switch (method) {
    case 'wins':             return team.wins
    case 'set_wins':         return team.setWins ?? 0
    case 'set_differential': return (team.setWins ?? 0) - (team.setLosses ?? 0)
    case 'points_for':       return team.pointsFor
  }
}

function setRatio(team: TeamStanding): number {
  const sw = team.setWins ?? 0
  const sl = team.setLosses ?? 0
  return sl === 0 ? sw : sw / sl
}

export interface BracketMatchSpec {
  roundNumber: number  // descending power-of-2: 4=quarters, 2=semis, 1=final. LB: 100+. GF: 200.
  matchNumber: number  // 1-indexed within round
  team1Seed: number | null
  team2Seed: number | null
  isBye: boolean
  winnerToRoundNumber: number | null   // explicit target round (replaces the old roundNumber/2 assumption)
  winnerToMatchNumber: number | null   // match_number in the target round
  winnerToSlot: 1 | 2 | null
  loserToRoundNumber: number | null    // for double elimination: LB round loser drops into
  loserToMatchNumber: number | null
  loserToSlot: 1 | 2 | null
  /** 1-based index of the cross-tier inflow feeding slot 1 (Nth loser of the source round). */
  team1InflowIndex?: number | null
  /** 1-based index of the cross-tier inflow feeding slot 2. */
  team2InflowIndex?: number | null
}

export interface BracketSpec {
  bracketSize: number
  rounds: number[]           // e.g. [4, 2, 1] for 8-team (WB rounds only)
  matches: BracketMatchSpec[]
  thirdPlaceMatch: BracketMatchSpec | null
  /** For all_play brackets: the match slot reserved for the best-loser wild card. */
  bestLoserSlot?: { roundNumber: number; matchNumber: number; slot: 1 | 2 }
}

// ── Math helpers ──────────────────────────────────────────────────────────────

export function nextPowerOf2(n: number): number {
  if (n <= 1) return 1
  return Math.pow(2, Math.ceil(Math.log2(n)))
}

/**
 * Display name for a round: an admin-set name (manual brackets M2 —
 * brackets.round_names, string keys) wins; otherwise infer from the size.
 */
export function roundDisplayName(
  roundNames: Record<string, string> | null | undefined,
  roundNumber: number,
  bracketSize: number,
  matchNumber?: number
): string {
  return roundNames?.[String(roundNumber)] ?? getRoundName(roundNumber, bracketSize, matchNumber)
}

export function getRoundName(roundNumber: number, bracketSize: number, matchNumber?: number): string {
  // Grand Final
  if (roundNumber >= GF_ROUND) return 'Grand Final'
  // Losers bracket
  if (roundNumber >= LB_ROUND_BASE) {
    const lbIndex = roundNumber - LB_ROUND_BASE + 1 // 1-based
    const n = Math.log2(bracketSize)
    const totalLbRounds = 2 * (n - 1)
    if (lbIndex === totalLbRounds) return 'LB Final'
    if (lbIndex === totalLbRounds - 1) return 'LB Semi-Finals'
    return `LB Round ${lbIndex}`
  }
  // Third-place match shares the final round but is its 2nd match.
  if (roundNumber === 1 && matchNumber === 2) return 'Third Place'
  // All-play brackets have non-power-of-2 rounds
  if (bracketSize === 6) {
    if (roundNumber === 3) return 'First Round'
    if (roundNumber === 2) return 'Semi-Finals'
    if (roundNumber === 1) return 'Final'
  }
  if (bracketSize === 14) {
    if (roundNumber === 4) return 'First Round'
    if (roundNumber === 3) return 'Quarter-Finals'
    if (roundNumber === 2) return 'Semi-Finals'
    if (roundNumber === 1) return 'Final'
  }
  // Winners bracket (standard). roundNumber = matches in the round, so the
  // round contains roundNumber * 2 teams. (The old bracketSize / roundNumber
  // formula mislabelled early rounds — e.g. a 16-team first round, round
  // number 8, came out as "Round of 4" instead of "Round of 16".)
  if (roundNumber === 1) return 'Final'
  if (roundNumber === 2) return 'Semi-Finals'
  if (roundNumber === 4) return 'Quarter-Finals'
  return `Round of ${roundNumber * 2}`
}

// ── Standard bracket seeding ──────────────────────────────────────────────────
// Produces seed pairings that protect top seeds from meeting early.
// E.g. 8-team: [[1,8],[4,5],[3,6],[2,7]]
// The order of matches determines which winners face each other next round.

export function generateFirstRoundPairings(bracketSize: number): [number, number][] {
  if (bracketSize === 2) return [[1, 2]]
  const sub = generateFirstRoundPairings(bracketSize / 2)
  return sub.flatMap(([a, b]) => [
    [a, bracketSize + 1 - a] as [number, number],
    [bracketSize + 1 - b, b] as [number, number],
  ])
}

// ── 6-team bracket generator ──────────────────────────────────────────────────
// All 6 teams play in the first round (no byes). All 3 winners advance.
// The 4th semifinalist is the "best loser" — determined after all R1 matches
// complete by tiebreaker: match wins → set wins → point diff → points for →
// head-to-head. Admin confirms via the bracket UI once R1 is done.
//
//  Round 3 (First Round):  M1: 1v6  M2: 2v5  M3: 3v4
//  Round 2 (Semi-Finals):  SF-A: W(M1) vs W(M3)   SF-B: W(M2) vs Best Loser
//  Round 1 (Final):        W(SF-A) vs W(SF-B)

export function generate6TeamBracketSpec(thirdPlaceGame = false): BracketSpec {
  const matches: BracketMatchSpec[] = [
    // First Round — all 6 teams play; best loser determined separately after R1
    { roundNumber: 3, matchNumber: 1, team1Seed: 1, team2Seed: 6, isBye: false,
      winnerToRoundNumber: 2, winnerToMatchNumber: 1, winnerToSlot: 1,
      loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    { roundNumber: 3, matchNumber: 2, team1Seed: 2, team2Seed: 5, isBye: false,
      winnerToRoundNumber: 2, winnerToMatchNumber: 2, winnerToSlot: 1,
      loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    { roundNumber: 3, matchNumber: 3, team1Seed: 3, team2Seed: 4, isBye: false,
      winnerToRoundNumber: 2, winnerToMatchNumber: 1, winnerToSlot: 2,
      loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    // Semi-Finals — losers go to 3rd place match when thirdPlaceGame is true
    { roundNumber: 2, matchNumber: 1, team1Seed: null, team2Seed: null, isBye: false,
      winnerToRoundNumber: 1, winnerToMatchNumber: 1, winnerToSlot: 1,
      loserToRoundNumber: thirdPlaceGame ? 1 : null,
      loserToMatchNumber: thirdPlaceGame ? 2 : null,
      loserToSlot: thirdPlaceGame ? 1 : null },
    { roundNumber: 2, matchNumber: 2, team1Seed: null, team2Seed: null, isBye: false,
      winnerToRoundNumber: 1, winnerToMatchNumber: 1, winnerToSlot: 2,
      loserToRoundNumber: thirdPlaceGame ? 1 : null,
      loserToMatchNumber: thirdPlaceGame ? 2 : null,
      loserToSlot: thirdPlaceGame ? 2 : null },
    // Final
    { roundNumber: 1, matchNumber: 1, team1Seed: null, team2Seed: null, isBye: false,
      winnerToRoundNumber: null, winnerToMatchNumber: null, winnerToSlot: null,
      loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
  ]

  const thirdPlaceMatch: BracketMatchSpec | null = thirdPlaceGame
    ? { roundNumber: 1, matchNumber: 2, team1Seed: null, team2Seed: null, isBye: false,
        winnerToRoundNumber: null, winnerToMatchNumber: null, winnerToSlot: null,
        loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null }
    : null

  return {
    bracketSize: 6,
    rounds: [3, 2, 1],
    matches,
    thirdPlaceMatch,
    bestLoserSlot: { roundNumber: 2, matchNumber: 2, slot: 2 },
  }
}

// ── 14-team all-play bracket generator ───────────────────────────────────────
// All 14 teams play in round 1 (no byes). 7 winners advance to QF.
// The 8th QF slot (QF4 slot 2) is reserved for the best loser wild card.
//
//  Round 4 (First Round):  M1:1v14  M2:2v13  M3:3v12  M4:4v11  M5:5v10  M6:6v9  M7:7v8
//  Round 3 (QF):           QF1: W(M1) vs W(M7)    QF2: W(M2) vs W(M6)
//                          QF3: W(M3) vs W(M5)    QF4: W(M4) vs [Best Loser]
//  Round 2 (SF):           SF1: W(QF1) vs W(QF3)  SF2: W(QF2) vs W(QF4)
//  Round 1 (Final):        W(SF1) vs W(SF2)

export function generate14TeamAllPlaySpec(): BracketSpec {
  const matches: BracketMatchSpec[] = [
    // ── First Round (R4) ────────────────────────────────────────────────────
    // M1 winner → QF1 slot 1;  M7 winner → QF1 slot 2  (standard bracket protection)
    { roundNumber: 4, matchNumber: 1, team1Seed: 1,  team2Seed: 14, isBye: false,
      winnerToRoundNumber: 3, winnerToMatchNumber: 1, winnerToSlot: 1, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    { roundNumber: 4, matchNumber: 2, team1Seed: 2,  team2Seed: 13, isBye: false,
      winnerToRoundNumber: 3, winnerToMatchNumber: 2, winnerToSlot: 1, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    { roundNumber: 4, matchNumber: 3, team1Seed: 3,  team2Seed: 12, isBye: false,
      winnerToRoundNumber: 3, winnerToMatchNumber: 3, winnerToSlot: 1, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    { roundNumber: 4, matchNumber: 4, team1Seed: 4,  team2Seed: 11, isBye: false,
      winnerToRoundNumber: 3, winnerToMatchNumber: 4, winnerToSlot: 1, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    { roundNumber: 4, matchNumber: 5, team1Seed: 5,  team2Seed: 10, isBye: false,
      winnerToRoundNumber: 3, winnerToMatchNumber: 3, winnerToSlot: 2, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    { roundNumber: 4, matchNumber: 6, team1Seed: 6,  team2Seed: 9,  isBye: false,
      winnerToRoundNumber: 3, winnerToMatchNumber: 2, winnerToSlot: 2, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    { roundNumber: 4, matchNumber: 7, team1Seed: 7,  team2Seed: 8,  isBye: false,
      winnerToRoundNumber: 3, winnerToMatchNumber: 1, winnerToSlot: 2, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },

    // ── Quarter-Finals (R3) ──────────────────────────────────────────────────
    // QF4 slot 2 is intentionally empty — filled by advanceBestLoser() after R1
    { roundNumber: 3, matchNumber: 1, team1Seed: null, team2Seed: null, isBye: false,
      winnerToRoundNumber: 2, winnerToMatchNumber: 1, winnerToSlot: 1, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    { roundNumber: 3, matchNumber: 2, team1Seed: null, team2Seed: null, isBye: false,
      winnerToRoundNumber: 2, winnerToMatchNumber: 2, winnerToSlot: 1, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    { roundNumber: 3, matchNumber: 3, team1Seed: null, team2Seed: null, isBye: false,
      winnerToRoundNumber: 2, winnerToMatchNumber: 1, winnerToSlot: 2, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    { roundNumber: 3, matchNumber: 4, team1Seed: null, team2Seed: null, isBye: false,
      winnerToRoundNumber: 2, winnerToMatchNumber: 2, winnerToSlot: 2, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },

    // ── Semi-Finals (R2) ─────────────────────────────────────────────────────
    { roundNumber: 2, matchNumber: 1, team1Seed: null, team2Seed: null, isBye: false,
      winnerToRoundNumber: 1, winnerToMatchNumber: 1, winnerToSlot: 1, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
    { roundNumber: 2, matchNumber: 2, team1Seed: null, team2Seed: null, isBye: false,
      winnerToRoundNumber: 1, winnerToMatchNumber: 1, winnerToSlot: 2, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },

    // ── Final (R1) ───────────────────────────────────────────────────────────
    { roundNumber: 1, matchNumber: 1, team1Seed: null, team2Seed: null, isBye: false,
      winnerToRoundNumber: null, winnerToMatchNumber: null, winnerToSlot: null, loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null },
  ]

  return {
    bracketSize: 14,
    rounds: [4, 3, 2, 1],
    matches,
    thirdPlaceMatch: null,
    bestLoserSlot: { roundNumber: 3, matchNumber: 4, slot: 2 },
  }
}

// ── Single elimination generator ──────────────────────────────────────────────

export function generateSingleEliminationSpec(
  teamsAdvancing: number,
  thirdPlaceGame = false
): BracketSpec {
  const bracketSize = nextPowerOf2(teamsAdvancing)
  const byes = bracketSize - teamsAdvancing

  // Rounds in descending order: [bracketSize/2, ..., 2, 1]
  const rounds: number[] = []
  for (let r = bracketSize / 2; r >= 1; r = Math.floor(r / 2)) {
    rounds.push(r)
  }

  const matches: BracketMatchSpec[] = []

  // ── Round 1 (first round of play) ────────────────────────────────────────
  const firstRound = bracketSize / 2
  const pairings = generateFirstRoundPairings(bracketSize)

  const byeSeeds = new Set<number>()
  for (let i = teamsAdvancing + 1; i <= bracketSize; i++) byeSeeds.add(i)

  for (let i = 0; i < pairings.length; i++) {
    const [s1, s2] = pairings[i]
    const matchNum = i + 1

    const nextRound = firstRound / 2
    const nextMatchNum = Math.ceil(matchNum / 2)
    const nextSlot: 1 | 2 = matchNum % 2 === 1 ? 1 : 2

    const isBye = byeSeeds.has(s1) || byeSeeds.has(s2)
    const realSeed1 = s1 <= teamsAdvancing ? s1 : null
    const realSeed2 = s2 <= teamsAdvancing ? s2 : null
    const team1Seed = isBye ? (realSeed1 ?? realSeed2) : realSeed1
    const team2Seed = isBye ? null : realSeed2

    // In a 4-team bracket the first round IS the semifinals — its losers feed
    // the third-place match. (Larger brackets wire this in the middle-rounds
    // loop below.)
    const isSemis = firstRound === 2

    matches.push({
      roundNumber: firstRound,
      matchNumber: matchNum,
      team1Seed,
      team2Seed,
      isBye,
      winnerToRoundNumber: nextRound >= 1 ? nextRound : null,
      winnerToMatchNumber: nextRound >= 1 ? nextMatchNum : null,
      winnerToSlot: nextRound >= 1 ? nextSlot : null,
      loserToRoundNumber: thirdPlaceGame && isSemis ? 1 : null,
      loserToMatchNumber: thirdPlaceGame && isSemis ? 2 : null,
      loserToSlot: thirdPlaceGame && isSemis ? (matchNum === 1 ? 1 : 2) : null,
    })
  }

  // ── Middle rounds (semis, quarters if needed) ─────────────────────────────
  for (let round = firstRound / 2; round >= 2; round = Math.floor(round / 2)) {
    const matchesInRound = round
    for (let m = 1; m <= matchesInRound; m++) {
      const nextRound = round / 2
      const nextMatchNum = Math.ceil(m / 2)
      const nextSlot: 1 | 2 = m % 2 === 1 ? 1 : 2

      matches.push({
        roundNumber: round,
        matchNumber: m,
        team1Seed: null,
        team2Seed: null,
        isBye: false,
        winnerToRoundNumber: nextRound >= 1 ? nextRound : null,
        winnerToMatchNumber: nextRound >= 1 ? nextMatchNum : null,
        winnerToSlot: nextRound >= 1 ? nextSlot : null,
        loserToRoundNumber: thirdPlaceGame && round === 2 ? 1 : null,
        loserToMatchNumber: thirdPlaceGame && round === 2 ? 2 : null,
        loserToSlot: thirdPlaceGame && round === 2 ? (m === 1 ? 1 : 2) : null,
      })
    }
  }

  // ── Final ─────────────────────────────────────────────────────────────────
  // The final's loser is the runner-up — it must NOT route anywhere. (It
  // previously pointed at the third-place match, which let the runner-up
  // clobber a semifinal loser's slot after the final completed.)
  if (firstRound > 1) {
    matches.push({
      roundNumber: 1,
      matchNumber: 1,
      team1Seed: null,
      team2Seed: null,
      isBye: false,
      winnerToRoundNumber: null,
      winnerToMatchNumber: null,
      winnerToSlot: null,
      loserToRoundNumber: null,
      loserToMatchNumber: null,
      loserToSlot: null,
    })
  }

  // ── Third place ───────────────────────────────────────────────────────────
  let thirdPlaceMatch: BracketMatchSpec | null = null
  if (thirdPlaceGame) {
    thirdPlaceMatch = {
      roundNumber: 1,
      matchNumber: 2,
      team1Seed: null,
      team2Seed: null,
      isBye: false,
      winnerToRoundNumber: null,
      winnerToMatchNumber: null,
      winnerToSlot: null,
      loserToRoundNumber: null,
      loserToMatchNumber: null,
      loserToSlot: null,
    }
  }

  return { bracketSize, rounds, matches, thirdPlaceMatch }
}

// ── Inflow bracket generator (flexible brackets Phase 2) ─────────────────────
//
// Lays out a bracket from { direct seeds, inflow slots, bye seeds } instead of
// a single power-of-2 size. Used for tiers that RECEIVE another tier's losers,
// e.g. Silver = seeds 9-10 (both byed to the semis) + the 4 Gold-QF losers:
//
//   Entry round (2 matches):  R1-A: inflow1 v inflow2   R1-B: inflow3 v inflow4
//   Semis:                    seed1 v W(R1-A)           seed2 v W(R1-B)
//   Final:                    W(SemiA) v W(SemiB)
//
// Structure: the entry round holds (direct − bye) seeds + all inflow slots;
// its winners join the bye seeds in a standard single-elim "main" bracket of
// mainSize = entryMatches + byeSeeds teams. Round numbering follows the main
// bracket's power-of-2 scheme (…4=quarters, 2=semis, 1=final); the entry round
// sits one level above at roundNumber = mainSize.

export interface InflowBracketOptions {
  /** Seeds that belong to this tier directly (tier-relative 1..directSeeds). */
  directSeeds: number
  /** Slots fed by another bracket's round losers. */
  inflowCount: number
  /** How many of the top direct seeds skip the entry round. */
  byeSeeds: number
  thirdPlaceGame?: boolean
}

export interface InflowSlotRef {
  roundNumber: number
  matchNumber: number
  slot: 1 | 2
  /** 1-based: the Nth loser (by match number) of the source round fills this slot. */
  inflowIndex: number
}

/**
 * Validate an inflow-bracket shape. Returns an error message, or null when the
 * combination lays out cleanly.
 */
export function validateInflowBracket(opts: InflowBracketOptions): string | null {
  const { directSeeds, inflowCount, byeSeeds } = opts
  if (inflowCount < 2) return 'A drop-down tier needs at least 2 incoming losers.'
  if (byeSeeds > directSeeds) return 'More byes than the tier has seeds.'
  const entryTeams = inflowCount + (directSeeds - byeSeeds)
  if (entryTeams % 2 !== 0) {
    return `The entry round has ${entryTeams} teams (${inflowCount} drop-downs + ${directSeeds - byeSeeds} seeds) — it must be an even number. Adjust the byes or the seed range.`
  }
  const mainSize = entryTeams / 2 + byeSeeds
  // Two drop-downs and nothing else: the entry round IS the final (a 6-team
  // top tier has two first-round losers, who play one consolation match).
  if (mainSize === 1) return null
  if (mainSize < 2 || (mainSize & (mainSize - 1)) !== 0) {
    return `After the entry round, ${mainSize} teams remain (${entryTeams / 2} winners + ${byeSeeds} byes) — that must be a power of 2 (2, 4, 8, …). Adjust the byes or the seed range.`
  }
  return null
}

export function generateInflowBracketSpec(
  opts: InflowBracketOptions,
): BracketSpec & { inflowSlots: InflowSlotRef[] } {
  const { directSeeds, inflowCount, byeSeeds, thirdPlaceGame = false } = opts
  const invalid = validateInflowBracket(opts)
  if (invalid) throw new Error(invalid)

  const entryTeams = inflowCount + (directSeeds - byeSeeds)
  const entryMatches = entryTeams / 2
  const mainSize = entryMatches + byeSeeds

  // One match in all: two drop-downs meet in the final, no main bracket below.
  if (mainSize === 1) {
    return {
      bracketSize: 2,
      rounds: [1],
      matches: [{
        roundNumber: 1, matchNumber: 1, team1Seed: null, team2Seed: null, isBye: false,
        winnerToRoundNumber: null, winnerToMatchNumber: null, winnerToSlot: null,
        loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null,
        team1InflowIndex: 1, team2InflowIndex: 2,
      }],
      thirdPlaceMatch: null,
      inflowSlots: [
        { roundNumber: 1, matchNumber: 1, slot: 1, inflowIndex: 1 },
        { roundNumber: 1, matchNumber: 1, slot: 2, inflowIndex: 2 },
      ],
    }
  }

  const entryRound = mainSize          // one power level above the main first round
  const mainFirstRound = mainSize / 2  // e.g. 2 = semis when mainSize is 4

  const matches: BracketMatchSpec[] = []
  const inflowSlots: InflowSlotRef[] = []

  // ── Entry-round slot assignment ────────────────────────────────────────────
  // Non-bye direct seeds first (they host the drop-downs where counts allow),
  // then inflow slots in source-match order.
  type EntrySlot = { seed: number | null; inflowIndex: number | null }
  const entrySlots: EntrySlot[] = []
  for (let s = byeSeeds + 1; s <= directSeeds; s++) entrySlots.push({ seed: s, inflowIndex: null })
  for (let i = 1; i <= inflowCount; i++) entrySlots.push({ seed: null, inflowIndex: i })

  // ── Main-round slot assignment ─────────────────────────────────────────────
  // Byes take one slot-1 per match first (so byes meet entry winners, not each
  // other, whenever possible); entry winners fill the remaining slots in order.
  const mainSlotOrder: { matchNumber: number; slot: 1 | 2 }[] = []
  for (let m = 1; m <= mainFirstRound; m++) mainSlotOrder.push({ matchNumber: m, slot: 1 })
  for (let m = 1; m <= mainFirstRound; m++) mainSlotOrder.push({ matchNumber: m, slot: 2 })
  const byePlacements = mainSlotOrder.slice(0, byeSeeds)
  const winnerPlacements = mainSlotOrder.slice(byeSeeds, byeSeeds + entryMatches)

  // When the entry round IS the semi-finals (two entry matches feeding the
  // final, no byes — e.g. a losers-only tier of four Gold quarter-final
  // losers), its losers play for 3rd. Without this the tier's "3rd place"
  // setting was silently dropped.
  const entryIsSemis = mainFirstRound === 1 && entryMatches === 2
  const entryThirdPlace = thirdPlaceGame && entryIsSemis

  // ── Entry-round matches ────────────────────────────────────────────────────
  for (let m = 1; m <= entryMatches; m++) {
    const s1 = entrySlots[(m - 1) * 2]
    const s2 = entrySlots[(m - 1) * 2 + 1]
    const target = winnerPlacements[m - 1]
    matches.push({
      roundNumber: entryRound,
      matchNumber: m,
      team1Seed: s1.seed,
      team2Seed: s2.seed,
      isBye: false,
      winnerToRoundNumber: mainFirstRound,
      winnerToMatchNumber: target.matchNumber,
      winnerToSlot: target.slot,
      loserToRoundNumber: entryThirdPlace ? 1 : null,
      loserToMatchNumber: entryThirdPlace ? 2 : null,
      loserToSlot: entryThirdPlace ? (m === 1 ? 1 : 2) : null,
      team1InflowIndex: s1.inflowIndex,
      team2InflowIndex: s2.inflowIndex,
    })
    if (s1.inflowIndex) inflowSlots.push({ roundNumber: entryRound, matchNumber: m, slot: 1, inflowIndex: s1.inflowIndex })
    if (s2.inflowIndex) inflowSlots.push({ roundNumber: entryRound, matchNumber: m, slot: 2, inflowIndex: s2.inflowIndex })
  }

  // ── Main bracket (standard single elim from mainFirstRound down) ──────────
  const byeSeedAt = new Map<string, number>()
  byePlacements.forEach((p, i) => byeSeedAt.set(`${p.matchNumber}:${p.slot}`, i + 1))

  for (let round = mainFirstRound; round >= 1; round = Math.floor(round / 2)) {
    const isFinal = round === 1
    for (let m = 1; m <= round; m++) {
      matches.push({
        roundNumber: round,
        matchNumber: m,
        team1Seed: round === mainFirstRound ? (byeSeedAt.get(`${m}:1`) ?? null) : null,
        team2Seed: round === mainFirstRound ? (byeSeedAt.get(`${m}:2`) ?? null) : null,
        isBye: false,
        winnerToRoundNumber: isFinal ? null : round / 2,
        winnerToMatchNumber: isFinal ? null : Math.ceil(m / 2),
        winnerToSlot: isFinal ? null : (m % 2 === 1 ? 1 : 2),
        loserToRoundNumber: thirdPlaceGame && round === 2 ? 1 : null,
        loserToMatchNumber: thirdPlaceGame && round === 2 ? 2 : null,
        loserToSlot: thirdPlaceGame && round === 2 ? (m === 1 ? 1 : 2) : null,
      })
    }
  }

  const thirdPlaceMatch: BracketMatchSpec | null = thirdPlaceGame && (mainFirstRound > 1 || entryIsSemis)
    ? {
        roundNumber: 1, matchNumber: 2, team1Seed: null, team2Seed: null, isBye: false,
        winnerToRoundNumber: null, winnerToMatchNumber: null, winnerToSlot: null,
        loserToRoundNumber: null, loserToMatchNumber: null, loserToSlot: null,
      }
    : null

  const rounds: number[] = [entryRound]
  for (let r = mainFirstRound; r >= 1; r = Math.floor(r / 2)) rounds.push(r)

  return {
    bracketSize: directSeeds + inflowCount,
    rounds,
    matches,
    thirdPlaceMatch,
    inflowSlots,
  }
}

// ── Double elimination generator ──────────────────────────────────────────────
//
// Round numbering:
//   Winners bracket:   same as single elim (powers of 2, e.g. 4,2,1 for 8-team)
//   Losers bracket:    LB_ROUND_BASE(100), 101, 102, …  (sequential)
//   Grand Final:       GF_ROUND (200)
//
// LB structure for bracketSize = 2^n:
//   LBR1 (offset 0):        WBR1 losers pair off → bracketSize/4 matches
//   For k = 1..n-1:
//     feed-in (offset 2k-1): WBRk+1 losers enter against LB survivors
//     pure LB (offset 2k):   LB survivors vs each other  (skipped for k=n-1)
//
// Total LB rounds = 2*(n-1), Grand Final is 1 additional match.

export function generateDoubleEliminationSpec(teamsAdvancing: number): BracketSpec {
  const bracketSize = nextPowerOf2(teamsAdvancing)

  // Fall back to single elim for 2-team brackets (DE doesn't make sense)
  if (bracketSize < 4) return generateSingleEliminationSpec(teamsAdvancing, false)

  const n = Math.log2(bracketSize) // number of WB rounds

  const byeSeeds = new Set<number>()
  for (let i = teamsAdvancing + 1; i <= bracketSize; i++) byeSeeds.add(i)

  // WB round numbers in play order: [bracketSize/2, bracketSize/4, …, 2, 1]
  const wbRoundsOrdered: number[] = []
  for (let r = bracketSize / 2; r >= 1; r = Math.floor(r / 2)) wbRoundsOrdered.push(r)
  // wbRoundsOrdered[0] = first WB round (most matches), wbRoundsOrdered[n-1] = 1 (WB Final)

  const allMatches: BracketMatchSpec[] = []

  // ── Winners bracket ────────────────────────────────────────────────────────
  const pairings = generateFirstRoundPairings(bracketSize)
  const firstWbRound = wbRoundsOrdered[0] // = bracketSize/2

  // WBR1 (first played round)
  for (let i = 0; i < pairings.length; i++) {
    const [s1, s2] = pairings[i]
    const matchNum = i + 1

    const isBye = byeSeeds.has(s1) || byeSeeds.has(s2)
    const realSeed1 = s1 <= teamsAdvancing ? s1 : null
    const realSeed2 = s2 <= teamsAdvancing ? s2 : null
    const team1Seed = isBye ? (realSeed1 ?? realSeed2) : realSeed1
    const team2Seed = isBye ? null : realSeed2

    const nextWbRound = firstWbRound / 2
    const winnerToMatchNum = Math.ceil(matchNum / 2)
    const winnerToSlot: 1 | 2 = matchNum % 2 === 1 ? 1 : 2

    // Loser goes to LBR1: WBR1 matches pair off (M1+M2 → LBR1/M1, M3+M4 → LBR1/M2, …)
    const lbMatchNum = Math.ceil(matchNum / 2)
    const lbSlot: 1 | 2 = matchNum % 2 === 1 ? 1 : 2

    allMatches.push({
      roundNumber: firstWbRound,
      matchNumber: matchNum,
      team1Seed,
      team2Seed,
      isBye,
      winnerToRoundNumber: nextWbRound,
      winnerToMatchNumber: winnerToMatchNum,
      winnerToSlot,
      loserToRoundNumber: isBye ? null : LB_ROUND_BASE,
      loserToMatchNumber: isBye ? null : lbMatchNum,
      loserToSlot: isBye ? null : lbSlot,
    })
  }

  // WB middle rounds (between first round and WB Final)
  for (let wbRoundIdx = 1; wbRoundIdx < n - 1; wbRoundIdx++) {
    const wbRound = wbRoundsOrdered[wbRoundIdx]
    const matchesInRound = wbRound // Round r always has r matches in the WB
    const nextWbRound = wbRound / 2
    // Feed-in LB round for this WB round's losers: LB offset = 2*wbRoundIdx - 1
    const lbFeedInRound = LB_ROUND_BASE + 2 * wbRoundIdx - 1

    for (let m = 1; m <= matchesInRound; m++) {
      const winnerToMatchNum = Math.ceil(m / 2)
      const winnerToSlot: 1 | 2 = m % 2 === 1 ? 1 : 2

      allMatches.push({
        roundNumber: wbRound,
        matchNumber: m,
        team1Seed: null,
        team2Seed: null,
        isBye: false,
        winnerToRoundNumber: nextWbRound,
        winnerToMatchNumber: winnerToMatchNum,
        winnerToSlot,
        loserToRoundNumber: lbFeedInRound,
        loserToMatchNumber: m, // same match number; loser is always slot 2 in feed-in rounds
        loserToSlot: 2,
      })
    }
  }

  // WB Final (round 1) — winner goes to GF slot 1, loser goes to LB Final slot 2
  const lbFinalRound = LB_ROUND_BASE + 2 * (n - 1) - 1
  allMatches.push({
    roundNumber: 1,
    matchNumber: 1,
    team1Seed: null,
    team2Seed: null,
    isBye: false,
    winnerToRoundNumber: GF_ROUND,
    winnerToMatchNumber: 1,
    winnerToSlot: 1,
    loserToRoundNumber: lbFinalRound,
    loserToMatchNumber: 1,
    loserToSlot: 2,
  })

  // ── Losers bracket ────────────────────────────────────────────────────────
  // LBR1 (offset 0): pairs WBR1 losers; bracketSize/4 matches
  const lbR1Count = bracketSize / 4

  for (let m = 1; m <= lbR1Count; m++) {
    allMatches.push({
      roundNumber: LB_ROUND_BASE,
      matchNumber: m,
      team1Seed: null,
      team2Seed: null,
      isBye: false,
      winnerToRoundNumber: LB_ROUND_BASE + 1, // → first feed-in round
      winnerToMatchNumber: m, // same match number in LBR2; LBR1 winners fill slot 1
      winnerToSlot: 1,
      loserToRoundNumber: null,
      loserToMatchNumber: null,
      loserToSlot: null,
    })
  }

  // Remaining LB rounds: alternating feed-in and pure-LB rounds
  for (let k = 1; k <= n - 1; k++) {
    const feedInOffset = 2 * k - 1
    const feedInRound = LB_ROUND_BASE + feedInOffset
    const isLbFinal = feedInOffset === 2 * (n - 1) - 1 // Last LB feed-in = LB Final

    // Feed-in round: WBR(k+1) losers enter. Match count = wbRoundsOrdered[k] matches.
    const feedInMatchCount = wbRoundsOrdered[k]

    for (let m = 1; m <= feedInMatchCount; m++) {
      // Winner goes to: LB Final → GF slot 2; otherwise next pure-LB round
      const nextRound = isLbFinal ? GF_ROUND : LB_ROUND_BASE + feedInOffset + 1
      const nextMatchNum = isLbFinal ? 1 : Math.ceil(m / 2)
      const nextSlot: 1 | 2 = isLbFinal ? 2 : (m % 2 === 1 ? 1 : 2)

      allMatches.push({
        roundNumber: feedInRound,
        matchNumber: m,
        team1Seed: null,
        team2Seed: null,
        isBye: false,
        winnerToRoundNumber: nextRound,
        winnerToMatchNumber: nextMatchNum,
        winnerToSlot: nextSlot,
        loserToRoundNumber: null,
        loserToMatchNumber: null,
        loserToSlot: null,
      })
    }

    if (!isLbFinal) {
      // Pure LB elimination round: feed-in winners play each other
      const pureOffset = feedInOffset + 1
      const pureRound = LB_ROUND_BASE + pureOffset
      const pureMatchCount = feedInMatchCount / 2
      const nextFeedInRound = LB_ROUND_BASE + pureOffset + 1

      for (let m = 1; m <= pureMatchCount; m++) {
        allMatches.push({
          roundNumber: pureRound,
          matchNumber: m,
          team1Seed: null,
          team2Seed: null,
          isBye: false,
          winnerToRoundNumber: nextFeedInRound, // → next feed-in, same match, slot 1
          winnerToMatchNumber: m,
          winnerToSlot: 1,
          loserToRoundNumber: null,
          loserToMatchNumber: null,
          loserToSlot: null,
        })
      }
    }
  }

  // Grand Final
  allMatches.push({
    roundNumber: GF_ROUND,
    matchNumber: 1,
    team1Seed: null,
    team2Seed: null,
    isBye: false,
    winnerToRoundNumber: null,
    winnerToMatchNumber: null,
    winnerToSlot: null,
    loserToRoundNumber: null,
    loserToMatchNumber: null,
    loserToSlot: null,
  })

  const rounds: number[] = []
  for (let r = bracketSize / 2; r >= 1; r = Math.floor(r / 2)) rounds.push(r)

  return { bracketSize, rounds, matches: allMatches, thirdPlaceMatch: null }
}

// ── Seeding from standings ────────────────────────────────────────────────────

export function seedFromStandings(
  standings: TeamStanding[],
  bracketSize: number,
  ptsMethod: StandingsSortMethod = 'wins',
  volleyballMode: 'match_based' | 'set_based' = 'match_based',
): TeamStanding[] {
  const isSetBased = volleyballMode === 'set_based'

  const sorted = [...standings].sort((a, b) => {
    if (isSetBased) {
      // Volleyball set-based: rank by set wins → set differential → point diff
      // (matches sortSetBased() on the public standings page)
      const swDiff = (b.setWins ?? 0) - (a.setWins ?? 0)
      if (swDiff !== 0) return swDiff
      const sdDiff = ((b.setWins ?? 0) - (b.setLosses ?? 0)) - ((a.setWins ?? 0) - (a.setLosses ?? 0))
      if (sdDiff !== 0) return sdDiff
      const pd = (b.pointsFor - b.pointsAgainst) - (a.pointsFor - a.pointsAgainst)
      return pd !== 0 ? pd : a.teamName.localeCompare(b.teamName)
    }
    // Standard match-based: rank by match wins → standings pts method → set ratio → point diff
    // (matches sortMatchBased() on the public standings page)
    if (b.wins !== a.wins) return b.wins - a.wins
    const ptsDiff = computeStandingsPts(b, ptsMethod) - computeStandingsPts(a, ptsMethod)
    if (ptsDiff !== 0) return ptsDiff
    const ratioDiff = setRatio(b) - setRatio(a)
    if (ratioDiff !== 0) return ratioDiff
    const pd = (b.pointsFor - b.pointsAgainst) - (a.pointsFor - a.pointsAgainst)
    // Dead level: by name, the same final tiebreak as the standings tab.
    return pd !== 0 ? pd : a.teamName.localeCompare(b.teamName)
  })
  return sorted.slice(0, bracketSize).map((t, i) => ({ ...t, seed: i + 1 }))
}

// Seeding for leagues with multiple divisions:
// Division winners get the top seeds (sorted by overall record),
// then wild cards fill remaining spots.
export function seedFromDivisionStandings(
  divisionStandings: { divisionId: string; divisionName: string; teams: TeamStanding[] }[],
  bracketSize: number
): TeamStanding[] {
  // Division winners (1st place in each division), sorted by overall record
  const winners = divisionStandings
    .map((div) => {
      const sorted = seedFromStandings(div.teams, 1)
      return sorted[0] ?? null
    })
    .filter(Boolean) as TeamStanding[]

  const winnerIds = new Set(winners.map((w) => w.teamId))

  // Wild cards: all non-winners, sorted by record
  const allNonWinners = divisionStandings
    .flatMap((div) => div.teams)
    .filter((t) => !winnerIds.has(t.teamId))

  const wildcards = seedFromStandings(allNonWinners, bracketSize - winners.length)

  return [...winners, ...wildcards]
    .slice(0, bracketSize)
    .map((t, i) => ({ ...t, seed: i + 1 }))
}

// Seeding from pool play standings.
// order === 'block'       (default): A1, A2, A3, B1, B2, B3  → seeds 1–6
// order === 'alternating':           A1, B1, A2, B2, A3, B3  → seeds 1–6
// advancePerPool: how many teams to take from each pool; defaults to equal split
export function seedFromPoolStandings(
  poolStandings: { poolId: string; poolName: string; teams: TeamStanding[] }[],
  bracketSize: number,
  order: 'block' | 'alternating' = 'block',
  advancePerPool?: number[]
): TeamStanding[] {
  if (poolStandings.length === 0) return []

  const defaultPerPool = Math.ceil(bracketSize / poolStandings.length)
  const sortedPools = poolStandings.map((pool, i) => {
    const sorted = seedFromStandings(pool.teams, pool.teams.length)
    const take = advancePerPool?.[i] ?? defaultPerPool
    return sorted.slice(0, take)
  })

  const seeded: TeamStanding[] = []

  if (order === 'alternating') {
    const maxLen = Math.max(...sortedPools.map((p) => p.length))
    for (let rank = 0; rank < maxLen && seeded.length < bracketSize; rank++) {
      for (const pool of sortedPools) {
        if (rank < pool.length && seeded.length < bracketSize) seeded.push(pool[rank])
      }
    }
  } else {
    for (const pool of sortedPools) {
      for (const team of pool) {
        if (seeded.length >= bracketSize) break
        seeded.push(team)
      }
    }
  }

  return seeded.slice(0, bracketSize).map((t, i) => ({ ...t, seed: i + 1 }))
}

// ── Bracket recommendation ────────────────────────────────────────────────────

export interface BracketRecommendation {
  bracketSize: number
  teamsAdvancing: number
  bracketType: BracketType
  reason: string
  alternatives: { bracketSize: number; teamsAdvancing: number; label: string }[]
}

export function recommendBracket(opts: {
  teamCount: number
  divisionCount: number
  poolCount: number
  eventType: 'league' | 'tournament' | 'pickup' | 'drop_in'
}): BracketRecommendation {
  const { teamCount, divisionCount, poolCount } = opts

  // Can't do a bracket with fewer than 2 teams
  if (teamCount < 2) {
    return {
      bracketSize: 2,
      teamsAdvancing: teamCount,
      bracketType: 'single_elimination',
      reason: 'Not enough teams for a bracket yet.',
      alternatives: [],
    }
  }

  const size = nextPowerOf2(Math.min(teamCount, 8))
  const advancing = Math.min(teamCount, size)

  // Build alternatives based on team count
  const alternatives: BracketRecommendation['alternatives'] = []
  const possibleSizes = [2, 4, 8, 16].filter(
    (s) => s <= teamCount && s !== advancing
  )
  for (const s of possibleSizes) {
    alternatives.push({
      bracketSize: s,
      teamsAdvancing: s,
      label: `Top ${s} teams`,
    })
  }

  if (poolCount >= 2) {
    return {
      bracketSize: nextPowerOf2(poolCount * 2),
      teamsAdvancing: poolCount * 2,
      bracketType: 'single_elimination',
      reason: `Top 2 teams from each of your ${poolCount} pools advance to a ${poolCount * 2}-team bracket. Pool seedings determine bracket seeds.`,
      alternatives,
    }
  }

  if (divisionCount >= 2) {
    return {
      bracketSize: nextPowerOf2(divisionCount * 2),
      teamsAdvancing: divisionCount * 2,
      bracketType: 'single_elimination',
      reason: `Top 2 teams from each of your ${divisionCount} divisions advance (division winner + runner-up). Division champions are top-seeded.`,
      alternatives: [
        ...alternatives,
        {
          bracketSize: nextPowerOf2(divisionCount),
          teamsAdvancing: divisionCount,
          label: `Division champions only (${divisionCount}-team bracket)`,
        },
      ],
    }
  }

  if (teamCount <= 4) {
    return {
      bracketSize: 4,
      teamsAdvancing: teamCount,
      bracketType: 'single_elimination',
      reason: `Clean ${teamCount}-team single elimination${teamCount < 4 ? ' with ' + (4 - teamCount) + ' bye(s)' : ''}.`,
      alternatives: [],
    }
  }

  if (teamCount === 6) {
    return {
      bracketSize: 6,
      teamsAdvancing: 6,
      bracketType: 'all_play',
      reason: 'All 6 teams play in round 1 — no byes. 3 winners advance to semis plus the best-losing team earns a wild card.',
      alternatives: [
        { bracketSize: 4, teamsAdvancing: 4, label: 'Top 4 teams only' },
        { bracketSize: 8, teamsAdvancing: 6, label: '8-team bracket (top 2 seeds get first-round byes)' },
      ],
    }
  }

  if (teamCount === 14) {
    return {
      bracketSize: 14,
      teamsAdvancing: 14,
      bracketType: 'all_play',
      reason: 'All 14 teams play in round 1 — no byes. 7 winners advance to QF plus the best-losing team earns a wild card.',
      alternatives: [
        { bracketSize: 8,  teamsAdvancing: 8,  label: 'Top 8 teams only' },
        { bracketSize: 16, teamsAdvancing: 14, label: '16-team bracket (top 2 seeds get first-round byes)' },
      ],
    }
  }

  const byeCount = size - teamCount
  return {
    bracketSize: size,
    teamsAdvancing: advancing,
    bracketType: 'single_elimination',
    reason: `${advancing}-team single elimination${byeCount > 0 ? `. Top ${byeCount} seed${byeCount > 1 ? 's' : ''} receive${byeCount === 1 ? 's' : ''} a first-round bye.` : '.'}`,
    alternatives,
  }
}

/**
 * Hand-seating guard: a team may appear at most once per round. A finalist in
 * the same round's third-place match (or one team in two semifinals) breaks
 * the shape rules medals are derived from — it is how one team ended up as
 * both Finalist and Third Place. Returns the conflicting match, if any.
 */
export function sameRoundConflict<M extends { id: string; roundNumber: number; team1Id: string | null; team2Id: string | null }>(
  matches: M[],
  target: { id: string; roundNumber: number },
  teamId: string,
): M | null {
  return matches.find((m) =>
    m.id !== target.id && m.roundNumber === target.roundNumber && (m.team1Id === teamId || m.team2Id === teamId),
  ) ?? null
}
