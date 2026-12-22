import { describe, expect, it } from 'vitest'
import { mayManageEvents } from './event-access-rule'

const league = (events: (string | null)[], organizerOf = ['a', 'b']) => mayManageEvents({ orgRole: 'league_admin', events, organizerOf })

describe('who may manage an event', () => {
  it('lets org admins manage everything', () => {
    expect(mayManageEvents({ orgRole: 'org_admin', events: [null], organizerOf: [] })).toBe(true)
  })
  it('keeps league admins to the events they organize', () => {
    expect(league(['a'])).toBe(true)
    expect(league(['a', 'b'])).toBe(true)
    expect(league(['c'])).toBe(false)
  })
  it('refuses their own event’s id sent with another event’s bracket', () => {
    expect(league(['a', 'c'])).toBe(false)
  })
  it('refuses things that weren’t found or belong to no event, and naming nothing', () => {
    expect(league(['a', null])).toBe(false)
    expect(league([])).toBe(false)
    expect(league(['a'], [])).toBe(false)
  })
  it('gives nobody else anything', () => {
    for (const orgRole of ['captain', 'player', null]) expect(mayManageEvents({ orgRole, events: ['a'], organizerOf: ['a'] })).toBe(false)
  })
})
