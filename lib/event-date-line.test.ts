import { describe, expect, it } from 'vitest'
import { eventDateLine, sessionOccupancy, weeklyTimes } from './event-date-line'

const tz = 'America/Toronto'
const now = new Date('2027-01-02T18:00:00Z')
const line = (o: Partial<Parameters<typeof eventDateLine>[0]>) => eventDateLine({ startDate: null, next: null, timeZone: tz, now, ...o })

describe('eventDateLine', () => {
  it('leads with the next session, in the club’s time zone', () => {
    // 1:30 a.m. UTC on the 4th is still Sunday evening in Toronto.
    const next = { startsAt: '2027-01-04T01:30:00Z', spotsLeft: 4 }
    expect(line({ startDate: '2026-09-20', next })).toBe('Next: Sunday, Jan 3 · 4 spots left')
    expect(line({ next: { ...next, spotsLeft: 1 } })).toBe('Next: Sunday, Jan 3 · 1 spot left')
    expect(line({ next: { ...next, spotsLeft: 0 } })).toBe('Next: Sunday, Jan 3 · Full')
    expect(line({ next: { ...next, spotsLeft: null } })).toBe('Next: Sunday, Jan 3')
  })
  it('says Started once the day has passed', () => {
    expect(line({ startDate: '2027-01-08' })).toBe('Starts Jan 8, 2027')
    expect(line({ startDate: '2027-01-02' })).toBe('Starts Jan 2, 2027')
    expect(line({ startDate: '2026-09-20' })).toBe('Started Sep 20, 2026')
    expect(line({})).toBe(null)
  })
})

describe('sessionOccupancy', () => {
  const base = { fullPass: 3, sessionSignUps: 2, dropIns: 4, registrationMode: 'session', sessionCapacity: 12, eventCapacity: 20 }
  it('adds passes, sign-ups and drop-ins', () => {
    expect(sessionOccupancy(base)).toEqual({ registeredCount: 9, capacity: 12, isFull: false })
    expect(sessionOccupancy({ ...base, sessionCapacity: 9 }).isFull).toBe(true)
  })
  it('season mode: sign-ups aren’t counted twice and the event cap applies', () => {
    expect(sessionOccupancy({ ...base, registrationMode: 'season', sessionCapacity: null })).toEqual({ registeredCount: 7, capacity: 20, isFull: false })
    expect(sessionOccupancy({ ...base, sessionCapacity: null }).capacity).toBe(null)
  })
})

describe('weeklyTimes', () => {
  it('reads like a sentence', () => {
    expect(weeklyTimes(['fri'], '18:30:00', '22:00:00')).toBe('Fridays, 6:30 PM – 10 PM')
    expect(weeklyTimes(['thu', 'tue'], '19:00', null)).toBe('Tuesdays and Thursdays, from 7 PM')
    expect(weeklyTimes(['wed', 'mon', 'fri'], null, null)).toBe('Mondays, Wednesdays and Fridays')
    expect(weeklyTimes(null, '09:00', '12:00')).toBe('9 AM – 12 PM')
    expect(weeklyTimes([], null, null)).toBe(null)
  })
})
