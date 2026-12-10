/**
 * KABOOM "What's new" pushes: the MAJOR features, sent once as a phone alert to everyone who has signed in to the game.
 *
 * Every player-facing change gets a line in the game's own `WHATS_NEW` list (public/rally-point/index.html), shown on
 * the home screen next time they play. Only a major one also goes here: same id and date as its WHATS_NEW line (a
 * test checks they match), a short title and body for the notification. The reminders cron sends each item once
 * (`sendRallyNews`, lib/rally-news-send.ts), and only while it's fresh (NEWS_FRESH_DAYS), so an old one never goes
 * out late. Keep these rare: a new mode or a big feature, not a fix or a drill.
 */
export type RallyNewsPush = { id: number; date: string; title: string; body: string }

export const RALLY_NEWS_PUSHES: RallyNewsPush[] = [
  // newest first
  { id: 100, date: '2026-12-10', title: 'New in KABOOM: Ranked play', body: 'Play online → Ranked match pairs you with someone near your rating. Win to climb from Bronze to Champion.' },
  { id: 12, date: '2026-12-07', title: 'New in KABOOM: tattoos, balls and gear', body: 'Ink seven places, try ten new balls and earn gear by playing and at your club. Tap to open your Locker room.' },
  { id: 8, date: '2026-12-07', title: 'New in KABOOM: Unlocks', body: 'Your club medals now unlock gear in the game: a Podium ball, medal shoes and a Gilded kit. Tap to see yours.' },
  { id: 6, date: '2026-12-07', title: 'New in KABOOM: What\u2019s new', body: 'New features and fixes now show on the home screen each time you open the game. Tap to see what\u2019s new.' },
  // e.g.:
  // { id: 9, date: '2026-12-20', title: 'New in KABOOM: Career mode', body: 'Take a rookie all the way to the national team. Tap to play.' },
]

/** How long after its date an item may still be sent (a cron that was down, a deploy that came later). */
export const NEWS_FRESH_DAYS = 7

/** The items still to send: not sent yet and dated within NEWS_FRESH_DAYS of today (YYYY-MM-DD, UTC), oldest first. */
export function newsDue(items: RallyNewsPush[], sentIds: Set<number>, today: string): RallyNewsPush[] {
  const t = Date.parse(today + 'T00:00:00Z')
  return items
    .filter((n) => !sentIds.has(n.id))
    .filter((n) => { const d = Date.parse(n.date + 'T00:00:00Z'); return Number.isFinite(d) && d <= t && t - d <= NEWS_FRESH_DAYS * 864e5 })
    .sort((a, b) => a.id - b.id)
}

/** The ids and dates in the game's WHATS_NEW list, read from the page's source. */
export function readWhatsNew(html: string): Map<number, string> {
  const block = html.slice(html.indexOf('const WHATS_NEW = ['))
  const end = block.indexOf('];')
  const out = new Map<number, string>()
  for (const m of block.slice(0, end).matchAll(/\[\s*(\d+),\s*'(\d{4}-\d\d-\d\d)'/g)) out.set(Number(m[1]), m[2])
  return out
}
