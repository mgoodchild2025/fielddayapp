import { describe, expect, it } from 'vitest'
import { dayBefore, lookAlertDue, statsDay, LOOK_ALERT_GAP_MS, readStatEvent, rollupPlays, type PlayRow } from './rally-stats'

const D = 'abcdef0123456789abcdef01'

describe('readStatEvent', () => {
  it('reads a valid event', () => {
    expect(readStatEvent({ d: D, e: 'match', p: 'ios', s: true, si: true, b: true })).toEqual({ device: D, event: 'match', platform: 'ios', standalone: true, signedIn: true, beach: true })
  })
  it('defaults the platform and only takes true as true', () => {
    expect(readStatEvent({ d: D, e: 'launch', p: 'toaster', s: 'yes', si: 1 })).toEqual({ device: D, event: 'launch', platform: 'other', standalone: false, signedIn: false, beach: false })
  })
  it('refuses bad ids and events', () => {
    for (const b of [null, 'x', {}, { d: 'ABC', e: 'launch' }, { d: D, e: 'drop table' }, { d: D + '0', e: 'launch' }]) expect(readStatEvent(b)).toBeNull()
  })
})

describe('lookAlertDue', () => {
  it('sends the first, then waits out the gap', () => {
    expect(lookAlertDue(null, 1000)).toBe(true)
    expect(lookAlertDue(1000, 1000 + LOOK_ALERT_GAP_MS - 1)).toBe(false)
    expect(lookAlertDue(1000, 1000 + LOOK_ALERT_GAP_MS)).toBe(true)
  })
})

describe('rollupPlays', () => {
  const row = (device: string, day: string, x: Partial<PlayRow> = {}): PlayRow => ({ device_id: device, day, platform: 'ios', standalone: false, signed_in: false, launches: 1, matches: 0, online_matches: 0, practice: 0, beach_matches: 0, ...x })
  it('counts days, distinct devices, returning players and splits', () => {
    const today = '2026-12-06'
    const r = rollupPlays([
      row('a', today, { matches: 2, beach_matches: 1, signed_in: true }),
      row('a', dayBefore(today, 3), { online_matches: 1 }),
      row('b', today, { platform: 'android', standalone: true }),
      row('c', dayBefore(today, 20), { platform: 'desktop', practice: 1 }),
      row('d', dayBefore(today, 40)), // outside the window
    ], today)
    expect(r.daily).toHaveLength(30)
    expect(r.daily[0].day).toBe(dayBefore(today, 29))
    expect(r.daily[29]).toEqual({ day: today, devices: 2, launches: 2, matches: 2, online: 0, practice: 0 })
    expect([r.today, r.week, r.month, r.returning, r.signedIn, r.installed]).toEqual([2, 2, 3, 1, 1, 1])
    expect(r.platforms).toEqual({ ios: 1, android: 1, desktop: 1 })
    expect(r.totals).toEqual({ launches: 4, matches: 2, online: 1, practice: 1, beach: 1 })
  })
})

describe('statsDay', () => {
  it('files a Toronto evening under that evening, not tomorrow', () => {
    expect(statsDay(new Date('2026-12-08T02:00:00Z'))).toBe('2026-12-07') // 9 pm EST
    expect(statsDay(new Date('2026-07-15T03:30:00Z'))).toBe('2026-07-14') // 11:30 pm EDT
  })
  it('moves to the new day at Toronto midnight', () => {
    expect(statsDay(new Date('2026-12-08T05:00:00Z'))).toBe('2026-12-08')
    expect(statsDay(new Date('2026-12-08T04:59:00Z'))).toBe('2026-12-07')
  })
})
