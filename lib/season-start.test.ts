import { describe, expect, it } from 'vitest'
import { lastSeason, seasonStartLine } from './season-start'
import type { CareerSeason } from './career'

describe('seasonStartLine', () => {
  const today = '2027-01-02'
  it('names the day until it starts', () => {
    expect(seasonStartLine('2027-01-08', today)).toBe('Starts Friday, Jan 8')
    expect(seasonStartLine('2027-01-03', today)).toBe('Starts tomorrow')
    expect(seasonStartLine('2027-01-02', today)).toBe('Starts today')
    expect(seasonStartLine('2028-01-07', today)).toBe('Starts Friday, Jan 7, 2028')
  })
  it('says nothing once it has started, or with no date', () => {
    expect(seasonStartLine('2026-12-31', today)).toBe(null)
    expect(seasonStartLine(null, today)).toBe(null)
  })
})

describe('lastSeason', () => {
  const s = (leagueId: string, sortDate: string, record: string | null) => ({ leagueId, sortDate, record }) as CareerSeason
  it('is the newest finished one with a record', () => {
    const all = [s('a', '2026-05-01', '3-4'), s('b', '2026-09-01', '8-4'), s('c', '2026-11-01', null), s('now', '2027-01-08', '1-0')]
    expect(lastSeason(all, ['now'])?.leagueId).toBe('b')
    expect(lastSeason([], [])).toBe(null)
  })
})
