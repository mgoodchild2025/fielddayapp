/**
 * Rally Point (the game at /rally-point): checks on what the game sends the server. Everything here is pure.
 * The game's own cleanMe/cleanTeam sanitise a look or team again before using one, so the server only has to keep
 * what it stores small and well-formed (an object of the expected shape, bounded numbers and strings).
 */

export type RallyFinal = [number, number, number, number] // sets team 0, sets team 1, points team 0, points team 1
export type RallyStats = { aces: number; kills: number; blocks: number; perfects: number }

const LOOK_MAX_BYTES = 6000
const TEAM_MAX_BYTES = 4000

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** A Locker room player: a plain object of numbers/strings/nested objects, under a size cap. Else null. */
export function cleanLook(v: unknown): Record<string, unknown> | null {
  if (!isObj(v) || v.on !== true) return null
  const keep = pruneJson(v, 0)
  if (!isObj(keep)) return null
  return JSON.stringify(keep).length <= LOOK_MAX_BYTES ? keep : null
}

/** The Teams screen: { teams: [{ name, kit, players: [{ name, num }] }, …] }, at most two teams of six. */
export function cleanTeamSet(v: unknown): { teams: unknown[] } | null {
  if (!isObj(v) || !Array.isArray(v.teams)) return null
  const teams = v.teams.slice(0, 2).map((t) => {
    if (!isObj(t)) return null
    const players = Array.isArray(t.players)
      ? t.players.slice(0, 6).map((p) => (isObj(p) ? { name: str(p.name, 14), num: int(p.num, 0, 99) } : null))
      : []
    return { name: str(t.name, 16), kit: str(t.kit, 24), country: typeof t.country === 'string' ? str(t.country, 24) : null, players }
  })
  const out = { teams }
  return JSON.stringify(out).length <= TEAM_MAX_BYTES ? out : null
}

export const PRACTICE_SKILLS = ['pass', 'dig', 'set', 'spike', 'serve', 'block'] as const
export const PRACTICE_LEVELS = ['easy', 'normal', 'hard'] as const
/** Practice bests: { "pass:normal": 12, … } — known skill:level keys only, whole numbers 0–9999. */
export function cleanPractice(v: unknown): Record<string, number> | null {
  if (!isObj(v)) return null
  const out: Record<string, number> = {}
  for (const s of PRACTICE_SKILLS) for (const l of PRACTICE_LEVELS) {
    const x = v[`${s}:${l}`]
    if (typeof x === 'number' && Number.isFinite(x) && x > 0) out[`${s}:${l}`] = int(x, 0, 9999)
  }
  return out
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
