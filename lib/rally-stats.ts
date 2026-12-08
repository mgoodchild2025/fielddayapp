/**
 * KABOOM Volleyball (code name Rally Point) play counts and the "someone's looking for a match" alert.
 * Pure parts, tested: what the game may send (`readStatEvent`), when an alert may go out (`lookAlertDue`), and the
 * Super admin page's numbers (`rollupPlays`). Anonymous: a random device id the game keeps in localStorage, never a
 * person (migration 221, app/api/rally-point/stat).
 */

export type StatEvent = 'launch' | 'match' | 'online' | 'practice'
export type StatPlatform = 'ios' | 'android' | 'desktop' | 'other'
export type ParsedStat = { device: string; event: StatEvent; platform: StatPlatform; standalone: boolean; signedIn: boolean; beach: boolean }

const EVENTS: StatEvent[] = ['launch', 'match', 'online', 'practice']
const PLATFORMS: StatPlatform[] = ['ios', 'android', 'desktop', 'other']

/** The game's message, or null. Booleans are only ever `true` when sent as `true`. */
export function readStatEvent(body: unknown): ParsedStat | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (typeof b.d !== 'string' || !/^[0-9a-f]{24}$/.test(b.d)) return null
  if (typeof b.e !== 'string' || !EVENTS.includes(b.e as StatEvent)) return null
  const platform = PLATFORMS.includes(b.p as StatPlatform) ? (b.p as StatPlatform) : 'other'
  return { device: b.d, event: b.e as StatEvent, platform, standalone: b.s === true, signedIn: b.si === true, beach: b.b === true }
}

/** At most one "someone's looking" alert per gap, whoever is looking. */
/**
 * Play counts are filed by the PLATFORM's calendar day (Toronto), not UTC: a UTC day files every evening game after
 * 7 pm (8 pm in summer) under tomorrow's date. The stat route writes with it and the Super page reads with it.
 */
export const STATS_TZ = 'America/Toronto'
export function statsDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: STATS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export const LOOK_ALERT_GAP_MS = 10 * 60_000
export const lookAlertDue = (lastAt: number | null, now = Date.now()) => lastAt == null || now - lastAt >= LOOK_ALERT_GAP_MS

export type PlayRow = {
  device_id: string; day: string; platform: string; standalone: boolean; signed_in: boolean
  launches: number; matches: number; online_matches: number; practice: number; beach_matches: number
}
export type DayStat = { day: string; devices: number; launches: number; matches: number; online: number; practice: number }

/** A YYYY-MM-DD `days` back from `today` (UTC dates, as the rows are stored). */
export function dayBefore(today: string, days: number): string {
  const t = Date.parse(`${today}T00:00:00Z`) - days * 86400_000
  return new Date(t).toISOString().slice(0, 10)
}

/**
 * Everything the stats page shows, from the last N days of rows: per day (oldest first, empty days included),
 * distinct devices today / 7 days / 30 days, devices that came back on 2+ days, and the splits over the window.
 */
export function rollupPlays(rows: PlayRow[], today: string, days = 30) {
  const from = dayBefore(today, days - 1)
  const inWin = rows.filter((r) => r.day >= from && r.day <= today)
  const byDay = new Map<string, DayStat>()
  for (let i = days - 1; i >= 0; i--) { const d = dayBefore(today, i); byDay.set(d, { day: d, devices: 0, launches: 0, matches: 0, online: 0, practice: 0 }) }
  const devDays = new Map<string, number>()
  const plat: Record<string, number> = {}
  const devPlat = new Map<string, string>()
  const signed = new Set<string>(), installed = new Set<string>()
  let launches = 0, matches = 0, online = 0, practice = 0, beach = 0
  for (const r of inWin) {
    const s = byDay.get(r.day)
    if (s) { s.devices++; s.launches += r.launches; s.matches += r.matches; s.online += r.online_matches; s.practice += r.practice }
    devDays.set(r.device_id, (devDays.get(r.device_id) ?? 0) + 1)
    devPlat.set(r.device_id, r.platform)
    if (r.signed_in) signed.add(r.device_id)
    if (r.standalone) installed.add(r.device_id)
    launches += r.launches; matches += r.matches; online += r.online_matches; practice += r.practice; beach += r.beach_matches
  }
  for (const p of devPlat.values()) plat[p] = (plat[p] ?? 0) + 1
  const distinctSince = (d: string) => new Set(inWin.filter((r) => r.day >= d).map((r) => r.device_id)).size
  return {
    daily: [...byDay.values()],
    today: distinctSince(today),
    week: distinctSince(dayBefore(today, 6)),
    month: devDays.size,
    returning: [...devDays.values()].filter((n) => n >= 2).length,
    signedIn: signed.size,
    installed: installed.size,
    platforms: plat,
    totals: { launches, matches, online, practice, beach },
  }
}
