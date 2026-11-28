/**
 * Kudos: fixed compliments a player gives a teammate or an opponent after a
 * game. Pure; tested in kudos.test.ts. Writes are in actions/kudos.ts.
 */

export const KUDOS_KINDS = [
  { kind: 'great_play', emoji: '💥', label: 'Great play' },
  { kind: 'hustle', emoji: '🏃', label: 'Hustle' },
  { kind: 'good_sport', emoji: '🤝', label: 'Good sport' },
  { kind: 'teammate', emoji: '🙌', label: 'Great teammate' },
  { kind: 'clutch', emoji: '🧊', label: 'Clutch' },
  { kind: 'leader', emoji: '📣', label: 'Leader' },
  { kind: 'mic_drop', emoji: '🎤', label: 'Mic drop' },
  { kind: 'mind_games', emoji: '🧠', label: 'Psychological warfare' },
  { kind: 'rent_free', emoji: '🏠', label: 'Rent free' },
  { kind: 'red_card_risk', emoji: '🟥', label: 'Red card risk' },
] as const

export type KudosKind = (typeof KUDOS_KINDS)[number]['kind']

export function isKudosKind(v: unknown): v is KudosKind {
  return KUDOS_KINDS.some((k) => k.kind === v)
}

export function kudosMeta(kind: string): { emoji: string; label: string } {
  return KUDOS_KINDS.find((k) => k.kind === kind) ?? { emoji: '👏', label: 'Kudos' }
}

/** Kudos open when the game starts and close 3 days later. */
export const KUDOS_WINDOW_MS = 3 * 24 * 60 * 60 * 1000

export function kudosOpen(scheduledAt: string | null, status: string | null, nowMs: number): boolean {
  if (!scheduledAt || status === 'cancelled' || status === 'postponed') return false
  const t = new Date(scheduledAt).getTime()
  return Number.isFinite(t) && nowMs >= t && nowMs - t <= KUDOS_WINDOW_MS
}

/** Counts by kind, most first (ties in list order). */
export function summarizeKudos(kinds: string[]): { kind: string; emoji: string; label: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const k of kinds) counts.set(k, (counts.get(k) ?? 0) + 1)
  const order = (k: string) => { const i = KUDOS_KINDS.findIndex((x) => x.kind === k); return i < 0 ? 99 : i }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || order(a[0]) - order(b[0]))
    .map(([kind, count]) => ({ kind, count, ...kudosMeta(kind) }))
}

/** "Sam L.", "Sam L. and Jo P.", "Sam L., Jo P. and Ana R." */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * The viewer's received kudos for one game, grouped by kind with who gave
 * each: [{ emoji: '🧊', label: 'Clutch', from: ['Jo P.', 'Sam L.'] }, …] —
 * most-given kind first (ties in list order), names alphabetical.
 */
export function groupReceivedKudos(rows: { kind: string; from: string }[]): { kind: string; emoji: string; label: string; from: string[] }[] {
  const byKind = new Map<string, string[]>()
  for (const r of rows) byKind.set(r.kind, [...(byKind.get(r.kind) ?? []), r.from])
  return summarizeKudos(rows.map((r) => r.kind)).map((k) => ({
    kind: k.kind, emoji: k.emoji, label: k.label,
    from: [...(byKind.get(k.kind) ?? [])].sort((a, b) => a.localeCompare(b)),
  }))
}

/** The receiver's alert: "Sam L. gave you kudos: 💥 Great play". */
export function kudosAlert(giverShortName: string, kind: string, opponent: boolean): { title: string; body: string } {
  const m = kudosMeta(kind)
  return {
    title: `${giverShortName} gave you kudos: ${m.emoji} ${m.label}`,
    body: opponent ? 'From the other team. That is some respect 👏' : 'From a teammate 👏',
  }
}

/** One of the team's games on the same night, for the Kudos card's game switcher. */
export interface KudosNightGame { gameId: string; opponent: string; at: string; done: boolean }

/**
 * Where "Next" goes after giving kudos: the first later game tonight the viewer
 * hasn't given kudos in, else the first earlier one; null when every game is done.
 */
export function nextKudosGame(games: KudosNightGame[], currentId: string): KudosNightGame | null {
  const sorted = [...games].sort((a, b) => a.at.localeCompare(b.at))
  const i = sorted.findIndex((g) => g.gameId === currentId)
  const open = (g: KudosNightGame) => g.gameId !== currentId && !g.done
  return sorted.slice(i + 1).find(open) ?? sorted.slice(0, Math.max(i, 0)).find(open) ?? null
}
