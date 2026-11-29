/**
 * Roster plan type-ahead: players who registered for an earlier event in the
 * org, found by name. Pure helpers; the search itself is `searchPastPlayers`
 * in actions/roster-notes.ts. Tested in past-players.test.ts.
 */

export interface PastPlayerRow {
  user_id: string | null
  created_at: string
  name: string | null
  eventName: string | null
}

export interface PastPlayer {
  userId: string
  name: string
  /** The most recent event they registered for — tells two Sam Lees apart. */
  lastEvent: string | null
}

/** "Sam" → "%Sam%", with LIKE wildcards in what was typed taken literally. */
export function likePattern(query: string): string {
  return `%${query.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

/**
 * How well a name matches what was typed: 0 = the name starts with it
 * ("ma" → Marcus), 1 = a later word does (Trista Maracle), 2 = anywhere
 * (Emma). Case and accents ignored.
 */
export function matchRank(name: string, query: string): number {
  const fold = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  const n = fold(name), q = fold(query)
  if (!q) return 2
  if (n.startsWith(q)) return 0
  if (n.split(/[\s\-'’]+/).some((w) => w.startsWith(q))) return 1
  return 2
}

/**
 * One entry per player (their newest registration first), minus anyone
 * excluded; names that start with what was typed come first, then names with
 * a word that does, then the rest — alphabetical within each.
 */
export function pickPastPlayers(rows: PastPlayerRow[], exclude: Set<string>, limit = 8, query = ''): PastPlayer[] {
  const sorted = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const all: PastPlayer[] = []
  const seen = new Set<string>()
  for (const r of sorted) {
    if (!r.user_id || !r.name?.trim() || seen.has(r.user_id) || exclude.has(r.user_id)) continue
    seen.add(r.user_id)
    all.push({ userId: r.user_id, name: r.name.trim(), lastEvent: r.eventName })
  }
  return all
    .map((p) => ({ p, rank: matchRank(p.name, query) }))
    .sort((a, b) => a.rank - b.rank || a.p.name.localeCompare(b.p.name))
    .slice(0, limit)
    .map((x) => x.p)
}

/** "sam.lee@gmail.com" → "s•••@gmail.com": enough to recognise, not to use. */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null
  const at = email.lastIndexOf('@')
  if (at < 1) return '•••'
  return `${email[0]}•••${email.slice(at)}`
}
