/**
 * Rally Point (the game at /rally-point): checks on what the game sends the server. Everything here is pure.
 * The game's own cleanMe/cleanTeam sanitise a look or team again before using one, so the server only has to keep
 * what it stores small and well-formed (an object of the expected shape, bounded numbers and strings).
 */

export type RallyFinal = [number, number, number, number] // sets team 0, sets team 1, points team 0, points team 1
export type RallyStats = { aces: number; kills: number; blocks: number; perfects: number }

const LOOK_MAX_BYTES = 6000
const TEAM_MAX_BYTES = 16000
const SAVED_TEAMS_MAX = 8

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** A Locker room player: a plain object of numbers/strings/nested objects, under a size cap. Else null. */
export function cleanLook(v: unknown): Record<string, unknown> | null {
  if (!isObj(v) || v.on !== true) return null
  const keep = pruneJson(v, 0)
  if (!isObj(keep)) return null
  return JSON.stringify(keep).length <= LOOK_MAX_BYTES ? keep : null
}

type CleanPlayer = { name: string; num: number; sex?: 'F' | 'M' }
type CleanTeam = { name: string; kit: string; country: string | null; city?: string; logo?: string; beach?: [number, number]; libero?: CleanPlayer; players: ({ name: string; num: number; sex?: 'F' | 'M' } | null)[] }
function cleanOneTeam(t: unknown): CleanTeam | null {
  if (!isObj(t)) return null
  const players = Array.isArray(t.players)
    ? t.players.slice(0, 6).map((p) => (isObj(p) ? { name: str(p.name, 14), num: int(p.num, 0, 99), ...(p.sex === 'F' || p.sex === 'M' ? { sex: p.sex as 'F' | 'M' } : {}) } : null)) // sex: set on the Teams screen, else unset
    : []
  const out: CleanTeam = { name: str(t.name, 16), kit: str(t.kit, 24), country: typeof t.country === 'string' ? str(t.country, 24) : null, players }
  if (isUuid(t.logo)) out.logo = t.logo // a Fieldday team's logo, by team id
  const bp = t.beach // the beach pair: [blocker row, defender row], two different rows of the six
  if (Array.isArray(bp) && bp.length === 2 && bp.every((x) => Number.isInteger(x) && x >= 0 && x < 6) && bp[0] !== bp[1]) out.beach = [bp[0], bp[1]]
  const L = t.libero // the libero (indoors): name, number and W/M from the Teams screen's libero row
  if (isObj(L)) out.libero = { name: str(L.name, 14), num: int(L.num, 0, 99), ...(L.sex === 'F' || L.sex === 'M' ? { sex: L.sex as 'F' | 'M' } : {}) }
  const city = typeof t.city === 'string' ? str(t.city, 16) : '' // its home town, for the PA ("Toronto Pancakes")
  if (city) out.city = city
  return out
}
/** The Teams screen: { teams: [two teams of six], saved?: [up to 8 teams kept to load later], at?: when saved }. */
export function cleanTeamSet(v: unknown): { teams: (CleanTeam | null)[]; saved?: CleanTeam[]; at?: number } | null {
  if (!isObj(v) || !Array.isArray(v.teams)) return null
  const out: { teams: (CleanTeam | null)[]; saved?: CleanTeam[]; at?: number } = { teams: v.teams.slice(0, 2).map(cleanOneTeam) }
  if (typeof v.at === 'number' && Number.isFinite(v.at) && v.at > 0) out.at = int(v.at, 0, 8.64e15) // when the device saved it (the newer copy wins)
  if (Array.isArray(v.saved)) out.saved = v.saved.slice(0, SAVED_TEAMS_MAX).map(cleanOneTeam).filter((t): t is CleanTeam => !!t && !!t.name)
  return JSON.stringify(out).length <= TEAM_MAX_BYTES ? out : null
}

export type FielddayRosterPlayer = { name: string; num: number | null; you: boolean }
/**
 * A Fieldday team's roster for the game: playing members only (coaches don't play), captain first, then by name;
 * names as "Sam L." (never a full name or an email), numbers from the player's card in that org (0–99 or null).
 */
export function fielddayRoster(
  members: { user_id: string | null; role: string }[],
  names: Map<string, string | null>,
  numbers: Map<string, string | null>,
  meId: string,
): FielddayRosterPlayer[] {
  const seen = new Set<string>()
  return members
    .filter((m): m is { user_id: string; role: string } => !!m.user_id && m.role !== 'coach' && !seen.has(m.user_id) && !!seen.add(m.user_id))
    .map((m) => ({ role: m.role, name: leaderboardName(names.get(m.user_id)), num: jerseyNumber(numbers.get(m.user_id)), you: m.user_id === meId }))
    .sort((a, b) => (a.role === 'captain' ? 0 : 1) - (b.role === 'captain' ? 0 : 1) || a.name.localeCompare(b.name))
    .map(({ name, num, you }) => ({ name, num, you }))
}
/** A player card's number is free text; the game takes a whole number 0–99 or nothing. */
export function jerseyNumber(v: string | null | undefined): number | null {
  const t = (v ?? '').trim()
  return /^\d{1,2}$/.test(t) ? Number(t) : null
}

export const PRACTICE_SKILLS = ['pass', 'dig', 'set', 'spike', 'serve', 'block', 'tip', 'roll', 'curve', 'setHigh', 'setQuick', 'setBack', 'setPipe', 'setTarget', 'dump', 'onTwo', 'line', 'cross', 'deep', 'cut', 'quick', 'quick31', 'quickA', 'float', 'jump', 'digTip', 'digRoll', 'digCut', 'serveZ1', 'serveZ5', 'serveShort'] as const
export const PRACTICE_LEVELS = ['easy', 'normal', 'hard'] as const
/** KABOOM ratings (Attack, Serve, Set, Pass & dig, Block, Stamina): their XP rides in `practice` as "xp:<key>". */
export const RATING_KEYS = ['atk', 'srv', 'set', 'def', 'blk', 'sta'] as const
/** Practice bests: { "pass:normal": 12, … } — known skill:level keys only, whole numbers 0–9999. */
export function cleanPractice(v: unknown): Record<string, number> | null {
  if (!isObj(v)) return null
  const out: Record<string, number> = {}
  for (const s of PRACTICE_SKILLS) for (const l of PRACTICE_LEVELS) {
    const x = v[`${s}:${l}`]
    if (typeof x === 'number' && Number.isFinite(x) && x > 0) out[`${s}:${l}`] = int(x, 0, 9999)
  }
  for (const r of RATING_KEYS) { // the game's ratings XP (KABOOM levels), kept beside the drill bests: the higher number wins
    const x = v[`xp:${r}`]
    if (typeof x === 'number' && Number.isFinite(x) && x > 0) out[`xp:${r}`] = int(x, 0, 99999)
  }
  return out
}

const TOUR_STAGES = ['pool', 'semi', 'final', 'bronze'] as const
const TOUR_MATCHES = ['quick', 'standard', 'full'] as const
type TourTeam = CleanTeam & { str: number; you?: true }
const teamIdx = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 7 ? v : null)
/**
 * The tournament (eight teams, pools then knockouts): a known shape only — eight teams, up to 24 results between
 * teams 0–7 with small set counts, a stage, a place. `at` is when the device saved it (the newer copy wins). Else null.
 */
export function cleanTour(v: unknown): Record<string, unknown> | null {
  if (isObj(v) && v.v === 1 && v.ended === true) return { v: 1, ended: true, at: int(v.at, 0, 8.64e15) } // thrown away (when, so an older copy elsewhere doesn't come back)
  if (!isObj(v) || v.v !== 1 || !Array.isArray(v.teams) || v.teams.length !== 8 || !Array.isArray(v.games)) return null
  const teams: TourTeam[] = []
  for (const t of v.teams) {
    const c = cleanOneTeam(t)
    if (!c || !isObj(t)) return null
    teams.push({ ...c, str: Math.min(1, Math.max(0, typeof t.str === 'number' && Number.isFinite(t.str) ? t.str : 0.5)), ...(t.you === true ? { you: true as const } : {}) })
  }
  const games = []
  for (const g of v.games.slice(0, 24)) {
    if (!isObj(g)) return null
    const a = teamIdx(g.a), b = teamIdx(g.b)
    if (a === null || b === null || a === b || !TOUR_STAGES.includes(g.stage as never)) return null
    games.push({ a, b, sa: int(g.sa, 0, 3), sb: int(g.sb, 0, 3), stage: g.stage })
  }
  const stage = v.stage === 'done' || TOUR_STAGES.includes(v.stage as never) ? v.stage : null
  if (!stage) return null
  const out: Record<string, unknown> = {
    v: 1, at: int(v.at, 0, 8.64e15), court: v.court === 'beach' ? 'beach' : 'indoor',
    match: TOUR_MATCHES.includes(v.match as never) ? v.match : 'quick', year: int(v.year, 2020, 2200),
    teams, games, round: int(v.round, 0, 3), stage, place: v.place == null ? null : int(v.place, 1, 8),
  }
  if (isObj(v.ko)) {
    const pair = (p: unknown) => (Array.isArray(p) && p.length === 2 && teamIdx(p[0]) !== null && teamIdx(p[1]) !== null ? [p[0], p[1]] : null)
    const semis = Array.isArray(v.ko.semis) ? v.ko.semis.slice(0, 2).map(pair) : []
    if (semis.length !== 2 || semis.some((s) => !s)) return null
    const ko: Record<string, unknown> = { semis }
    for (const k of ['mySemi', 'myFinal', 'myBronze']) { const i = teamIdx(v.ko[k]); if (i !== null) ko[k] = i }
    out.ko = ko
  }
  return JSON.stringify(out).length <= TEAM_MAX_BYTES ? out : null
}
/** Tournaments won: up to six banners { placement 'gold', color #rrggbb|null, team, event, org, year }. */
export function cleanCups(v: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(v)) return null
  return v.slice(0, 6).filter(isObj).filter((c) => c.placement === 'gold').map((c) => ({
    placement: 'gold', color: typeof c.color === 'string' && /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : null,
    team: str(c.team, 16), event: str(c.event, 40), org: str(c.org, 40), year: int(c.year, 2020, 2200),
  }))
}

/** A final score: four small whole numbers, a believable volleyball result. */
export function cleanFinal(v: unknown): RallyFinal | null {
  if (!Array.isArray(v) || v.length !== 4) return null
  const [s0, s1, p0, p1] = v
  if (![s0, s1, p0, p1].every((n) => Number.isInteger(n))) return null
  if (s0 < 0 || s1 < 0 || s0 > 3 || s1 > 3 || p0 < 0 || p1 < 0 || p0 > 99 || p1 > 99) return null
  if (s0 === s1 && p0 === p1) return null // somebody has to have won
  return [s0, s1, p0, p1]
}

/** One player's numbers from a match, each 0–200. */
export function cleanStats(v: unknown): RallyStats {
  const o = isObj(v) ? v : {}
  return { aces: int(o.aces, 0, 200), kills: int(o.kills, 0, 200), blocks: int(o.blocks, 0, 200), perfects: int(o.perfects, 0, 200) }
}

export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

/** A public file in our own Supabase storage (https, same host, /storage/v1/object/public/…) — the only logos we fetch. */
export function isOurStorageUrl(url: string, supabaseUrl: string | undefined): boolean {
  if (!supabaseUrl) return false
  try {
    const u = new URL(url), ours = new URL(supabaseUrl)
    return u.protocol === 'https:' && u.host === ours.host && !u.username && !u.password && u.pathname.startsWith('/storage/v1/object/public/')
  } catch { return false }
}

function int(v: unknown, lo: number, hi: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : lo
}
function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : ''
}
// JSON values only (no functions, no huge strings), three levels deep at most
function pruneJson(v: unknown, depth: number): unknown {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  if (typeof v === 'boolean') return v
  if (typeof v === 'string') return v.slice(0, 40)
  if (v === null || depth > 3) return null
  if (Array.isArray(v)) return v.slice(0, 16).map((x) => pruneJson(x, depth + 1))
  if (isObj(v)) {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v).slice(0, 40)) if (/^[A-Za-z0-9_]{1,24}$/.test(k)) out[k] = pruneJson(x, depth + 1)
    return out
  }
  return null
}

/** A leaderboard name: first name and last initial ("Sam L."), never an email or a full name. */
export function leaderboardName(fullName: string | null | undefined): string {
  const parts = (fullName || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return 'Player'
  const first = parts[0].slice(0, 16)
  const last = parts.length > 1 ? parts[parts.length - 1] : ''
  return last ? `${first} ${last[0].toUpperCase()}.` : first
}

export type RankRow = { user_id: string; wins: number; losses: number; matches: number }

/** Competition ranking (1, 2, 2, 4) by wins, then fewer losses. */
export function rankRows<T extends RankRow>(rows: T[]): (T & { rank: number })[] {
  let rank = 0
  return rows.map((r, i) => {
    const prev = rows[i - 1]
    if (!prev || prev.wins !== r.wins || prev.losses !== r.losses) rank = i + 1
    return { ...r, rank }
  })
}

/** KABOOM ranked play (migration 223): the tier a rating is in. The first PLACEMENT_GAMES ranked matches are placement
 *  matches. The game has the same table (RANKED_TIERS in public/rally-point/index.html): change both together. */
export const PLACEMENT_GAMES = 5
export const RANKED_TIERS = [
  { name: 'Bronze', from: 0 }, { name: 'Silver', from: 1050 }, { name: 'Gold', from: 1150 },
  { name: 'Platinum', from: 1250 }, { name: 'Diamond', from: 1375 }, { name: 'Champion', from: 1500 },
] as const
export function rankedTier(rating: number, games: number): string {
  if (games < PLACEMENT_GAMES) return `Placement ${games} of ${PLACEMENT_GAMES}`
  let t: string = RANKED_TIERS[0].name
  for (const x of RANKED_TIERS) if (rating >= x.from) t = x.name
  return t
}
/** A ranked match's rating change for one player, from rally_point_rate / rally_point_forfeit's answer. */
export function ratingChangeFor(change: unknown, userId: string): number | null {
  if (!change || typeof change !== 'object' || Array.isArray(change)) return null
  const v = (change as Record<string, unknown>)[userId]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** Ranked seasons (migration 224): UTC calendar months, keyed 'YYYY-MM'. */
export function seasonKey(d: Date = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** "December 2026" for '2026-12'; '' for anything else. */
export function seasonLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key)
  const i = m ? Number(m[2]) - 1 : -1
  return m && i >= 0 && i < 12 ? `${MONTHS[i]} ${m[1]}` : ''
}
/** The soft reset at a new season (the same sum as rally_point_season_roll): halfway back to 1000. */
export const seasonReset = (rating: number): number => Math.round(1000 + (rating - 1000) * 0.5)
export type RankedSeason = { s: string; rating: number; peak: number; wins: number; losses: number; tier: string }
/** Finished seasons from rally_point_ratings.history, newest first, each with the tier its best rating reached. */
export function cleanSeasons(v: unknown): RankedSeason[] {
  if (!Array.isArray(v)) return []
  const out: RankedSeason[] = []
  for (const h of v) {
    if (!h || typeof h !== 'object') continue
    const o = h as Record<string, unknown>
    const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.round(x) : 0)
    if (typeof o.s !== 'string' || !seasonLabel(o.s)) continue
    const peak = n(o.peak), wins = n(o.wins), losses = n(o.losses)
    out.push({ s: o.s, rating: n(o.rating), peak, wins, losses, tier: rankedTier(peak, PLACEMENT_GAMES) })
  }
  return out.sort((a, b) => (a.s < b.s ? 1 : -1)).slice(0, 36)
}

/** Free flight (migrations 225, 227): the venues with a ring course, and a run's "ghost" as the game records it. */
export const FLIGHT_VENUES = ['arena', 'beach', 'sar', 'orb', 'river'] as const
export type FlightVenue = (typeof FLIGHT_VENUES)[number]
export const isFlightVenue = (v: unknown): v is FlightVenue => typeof v === 'string' && (FLIGHT_VENUES as readonly string[]).includes(v)
export type FlightGhost = { dt: number; s: number[]; sp: number[] }
/** A course time in ms worth keeping: 5 s to 30 min. */
export const flightMs = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 5_000 && v <= 1_800_000 ? Math.round(v) : null
/**
 * A recorded run, checked before it is stored and handed to other players: samples every 0.05–0.5 s of
 * [x, y, z, yaw] (at most 3000, coordinates within 5 km), ring splits in order, and a length that matches the time.
 * Returns null for anything else.
 */
export function cleanGhost(v: unknown, ms: number): FlightGhost | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>, dt = o.dt, s = o.s, sp = o.sp
  if (typeof dt !== 'number' || !(dt >= 0.05 && dt <= 0.5)) return null
  if (!Array.isArray(s) || s.length < 8 || s.length % 4 || s.length > 4 * 3000) return null
  if (!Array.isArray(sp) || sp.length < 2 || sp.length > 32) return null
  const out: number[] = []
  for (let i = 0; i < s.length; i++) {
    const n = s[i]
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 5000) return null
    out.push(Math.round(n * (i % 4 === 3 ? 100 : 10)) / (i % 4 === 3 ? 100 : 10))
  }
  const splits: number[] = []
  for (const n of sp) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > ms / 1000 + 1 || (splits.length && n < splits[splits.length - 1])) return null
    splits.push(Math.round(n * 100) / 100)
  }
  const len = (out.length / 4 - 1) * dt, secs = ms / 1000
  if (len < secs * 0.8 - 1 || len > secs * 1.2 + 1) return null
  return { dt, s: out, sp: splits }
}
