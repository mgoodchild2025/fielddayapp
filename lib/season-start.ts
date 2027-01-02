import type { CareerSeason } from '@/lib/career'

const dayNumber = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86_400_000)

/** "Starts Friday, Jan 8" for an event that hasn't begun; null once it has. Both are calendar days in the club's timezone. */
export function seasonStartLine(start: string | null | undefined, today: string): string | null {
  if (!start) return null
  const day = start.slice(0, 10)
  const away = dayNumber(day) - dayNumber(today)
  if (Number.isNaN(away) || away < 0) return null
  if (away === 0) return 'Starts today'
  if (away === 1) return 'Starts tomorrow'
  return `Starts ${new Date(`${day}T12:00:00Z`).toLocaleDateString('en-CA', {
    weekday: 'long', month: 'short', day: 'numeric', ...(away > 300 ? { year: 'numeric' } : {}), timeZone: 'UTC',
  })}`
}

/** The newest season with a record, leaving out the events being played now: what to show before the first game. */
export function lastSeason(seasons: CareerSeason[], currentLeagueIds: string[]): CareerSeason | null {
  const done = seasons.filter((s) => s.record && !currentLeagueIds.includes(s.leagueId))
  return done.sort((a, b) => (a.sortDate < b.sortDate ? 1 : -1))[0] ?? null
}
