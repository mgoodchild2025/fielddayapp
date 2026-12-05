/**
 * Every team slot in a bracket is fed by at most ONE route (a winner or a
 * loser of one match). Two routes into the same slot means the second result
 * silently overwrites the first team — a quarter-final winner just vanishes.
 * Pure; tested. Used by updateMatchRouting and the Edit Match picker.
 */
export interface MatchRoutes {
  id: string
  winnerToMatchId: string | null
  winnerToSlot: number | null
  loserToMatchId: string | null
  loserToSlot: number | null
}

/** Ids of the OTHER matches that already send a team into target's slot. */
export function feedersOf(all: MatchRoutes[], targetId: string, slot: number, exceptId: string): string[] {
  return all
    .filter((m) => m.id !== exceptId)
    .filter((m) =>
      (m.winnerToMatchId === targetId && (m.winnerToSlot ?? 1) === slot) ||
      (m.loserToMatchId === targetId && (m.loserToSlot ?? 1) === slot))
    .map((m) => m.id)
}

/**
 * Why a proposed routing for `next.id` would put two teams into one slot, or
 * null when it's fine. `others` = the other matches' current routes.
 */
export function routingClash(others: MatchRoutes[], next: MatchRoutes): { outcome: 'winner' | 'loser'; slot: number; feederId: string | null } | null {
  const w = next.winnerToMatchId ? { target: next.winnerToMatchId, slot: next.winnerToSlot ?? 1 } : null
  const l = next.loserToMatchId ? { target: next.loserToMatchId, slot: next.loserToSlot ?? 1 } : null
  if (w && l && w.target === l.target && w.slot === l.slot) return { outcome: 'loser', slot: l.slot, feederId: null }
  for (const [outcome, r] of [['winner', w], ['loser', l]] as const) {
    if (!r) continue
    const clash = feedersOf(others, r.target, r.slot, next.id)
    if (clash.length > 0) return { outcome, slot: r.slot, feederId: clash[0] }
  }
  return null
}

/** The slot to suggest when an admin picks a destination: the free one, else 1. */
export function freeSlot(all: MatchRoutes[], targetId: string, exceptId: string, current: number = 1): 1 | 2 {
  const taken = (s: number) => feedersOf(all, targetId, s, exceptId).length > 0
  if (!taken(current)) return current === 2 ? 2 : 1
  if (!taken(1)) return 1
  if (!taken(2)) return 2
  return current === 2 ? 2 : 1
}
