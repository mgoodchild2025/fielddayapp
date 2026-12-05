import { describe, expect, it } from 'vitest'
import { feedersOf, freeSlot, routingClash, type MatchRoutes } from './bracket-route-clash'

const r = (id: string, w: string | null, ws: number | null, l: string | null = null, ls: number | null = null): MatchRoutes =>
  ({ id, winnerToMatchId: w, winnerToSlot: ws, loserToMatchId: l, loserToSlot: ls })

// Gold QFs into two semis; losers into Silver semis.
const qfs = [r('qf1', 'sf1', 1, 's1', 1), r('qf2', 'sf1', 2, 's1', 2), r('qf3', 'sf2', 1, 's2', 1), r('qf4', 'sf2', 2, 's2', 2)]

describe('routingClash', () => {
  it('accepts a correct quarter-final layout', () => {
    for (const m of qfs) expect(routingClash(qfs, m)).toBeNull()
  })

  it('refuses two winners into one semi-final slot (the Friday bug)', () => {
    expect(routingClash(qfs, r('qf2', 'sf1', 1, 's1', 2))).toEqual({ outcome: 'winner', slot: 1, feederId: 'qf1' })
  })

  it('refuses two losers into one drop-down slot, across brackets', () => {
    expect(routingClash(qfs, r('qf3', 'sf2', 1, 's2', 2))).toEqual({ outcome: 'loser', slot: 2, feederId: 'qf4' })
  })

  it('refuses a match sending its winner and loser to the same slot', () => {
    expect(routingClash([], r('x', 'sf1', 1, 'sf1', 1))?.outcome).toBe('loser')
    expect(routingClash([], r('x', 'final', 1, 'third', 1))).toBeNull()
  })

  it("re-saving a match's own routes is fine; a missing slot counts as 1", () => {
    expect(routingClash(qfs, qfs[0])).toBeNull()
    expect(feedersOf([r('a', 't', null)], 't', 1, 'b')).toEqual(['a'])
  })
})

describe('freeSlot', () => {
  it('suggests the open slot', () => {
    const one = [qfs[0]]
    expect(freeSlot(one, 'sf1', 'qf2')).toBe(2)
    expect(freeSlot(one, 'sf2', 'qf3')).toBe(1)
    expect(freeSlot(qfs, 'sf1', 'qf2', 2)).toBe(2)
  })
})
