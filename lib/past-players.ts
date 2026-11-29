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

/** One entry per player (their newest registration first), minus anyone excluded. */
export function pickPastPlayers(rows: PastPlayerRow[], exclude: Set<string>, limit = 8): PastPlayer[] {
  const sorted = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const out: PastPlayer[] = []
  const seen = new Set<string>()
  for (const r of sorted) {
    if (!r.user_id || !r.name?.trim() || seen.has(r.user_id) || exclude.has(r.user_id)) continue
    seen.add(r.user_id)
    out.push({ userId: r.user_id, name: r.name.trim(), lastEvent: r.eventName })
    if (out.length >= limit) break
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** "sam.lee@gmail.com" → "s•••@gmail.com": enough to recognise, not to use. */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null
  const at = email.lastIndexOf('@')
  if (at < 1) return '•••'
  return `${email[0]}•••${email.slice(at)}`
}
