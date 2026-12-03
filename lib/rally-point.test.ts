import { describe, it, expect } from 'vitest'
import { cleanFinal, cleanLook, cleanPractice, cleanStats, cleanTeamSet, isUuid, leaderboardName, rankRows } from './rally-point'

describe('cleanPractice', () => {
  it('keeps known skill:level bests as whole numbers and drops the rest', () => {
    expect(cleanPractice({ 'pass:easy': 12.4, 'dig:hard': 1e9, 'spike:normal': -3, 'serve:normal': 'x', 'hack:easy': 5, 'pass:insane': 4 }))
      .toEqual({ 'pass:easy': 12, 'dig:hard': 9999 })
  })
  it('refuses anything but an object', () => {
    expect(cleanPractice(null)).toBeNull()
    expect(cleanPractice([1, 2])).toBeNull()
    expect(cleanPractice({})).toEqual({})
  })
})

describe('cleanFinal', () => {
  it('keeps a real result', () => expect(cleanFinal([1, 0, 11, 7])).toEqual([1, 0, 11, 7]))
  it('refuses a tie and nonsense', () => {
    expect(cleanFinal([0, 0, 5, 5])).toBeNull()
    expect(cleanFinal([4, 0, 11, 0])).toBeNull()
    expect(cleanFinal([1, 0, 11.5, 3])).toBeNull()
    expect(cleanFinal([1, 0, 11])).toBeNull()
    expect(cleanFinal('1-0')).toBeNull()
  })
})

describe('cleanStats', () => {
  it('bounds every number and drops the rest', () => {
    expect(cleanStats({ aces: 3, kills: 1e9, blocks: -4, perfects: 'x', extra: 7 })).toEqual({ aces: 3, kills: 200, blocks: 0, perfects: 0 })
    expect(cleanStats(null)).toEqual({ aces: 0, kills: 0, blocks: 0, perfects: 0 })
  })
})

describe('cleanLook', () => {
  it('keeps a saved player and prunes odd keys', () => {
    const look = cleanLook({ on: true, sex: 'F', body: { height: 0.6 }, 'bad key': 1, fn: () => 1 })
    expect(look).toEqual({ on: true, sex: 'F', body: { height: 0.6 }, fn: null })
  })
  it('refuses a player that was never saved, and oversize data', () => {
    expect(cleanLook({ on: false })).toBeNull()
    expect(cleanLook({ on: true, a: Array.from({ length: 16 }, () => 'x'.repeat(40)), b: Array.from({ length: 16 }, () => Array.from({ length: 16 }, () => 'y'.repeat(40))) })).toBeNull()
  })
})

describe('cleanTeamSet', () => {
  it('keeps names, kits and numbers in range', () => {
    expect(cleanTeamSet({ teams: [{ name: 'KABOOM', kit: 'kaboom', players: [{ name: 'SAM', num: 140 }] }] }))
      .toEqual({ teams: [{ name: 'KABOOM', kit: 'kaboom', country: null, players: [{ name: 'SAM', num: 99 }] }] })
    expect(cleanTeamSet({ teams: [{ name: 'X', kit: 'royal', country: 'canada', players: [] }] })?.teams[0]).toMatchObject({ country: 'canada' })
    expect(cleanTeamSet({ teams: 'x' })).toBeNull()
  })
})

describe('isUuid', () => {
  it('accepts only a uuid', () => {
    expect(isUuid('7f9c2a1e-1b2c-4d3e-8f90-123456789abc')).toBe(true)
    expect(isUuid('7f9c2a1e')).toBe(false)
  })
})


describe('leaderboardName', () => {
  it('is first name and last initial', () => {
    expect(leaderboardName('Sam Lee')).toBe('Sam L.')
    expect(leaderboardName('  Avery  van  Stone ')).toBe('Avery S.')
    expect(leaderboardName('Cher')).toBe('Cher')
    expect(leaderboardName(null)).toBe('Player')
  })
})

describe('rankRows', () => {
  it('shares a rank on the same record', () => {
    const r = rankRows([
      { user_id: 'a', wins: 5, losses: 1, matches: 6 },
      { user_id: 'b', wins: 5, losses: 1, matches: 6 },
      { user_id: 'c', wins: 5, losses: 2, matches: 7 },
    ])
    expect(r.map((x) => x.rank)).toEqual([1, 1, 3])
  })
})
