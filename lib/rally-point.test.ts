import { describe, it, expect } from 'vitest'
import { cleanGhost, flightMs, isFlightVenue, rankedTier, ratingChangeFor, seasonKey, seasonLabel, seasonReset, cleanSeasons, cleanCups, cleanFinal, cleanLook, cleanPractice, cleanTour, cleanStats, cleanTeamSet, fielddayRoster, isOurStorageUrl, isUuid, jerseyNumber, leaderboardName, rankRows } from './rally-point'

describe('cleanPractice', () => {
  it('keeps known skill:level bests as whole numbers and drops the rest', () => {
    expect(cleanPractice({ 'pass:easy': 12.4, 'dig:hard': 1e9, 'spike:normal': -3, 'serve:normal': 'x', 'hack:easy': 5, 'pass:insane': 4 }))
      .toEqual({ 'pass:easy': 12, 'dig:hard': 9999 })
  })
  it('keeps ratings XP (xp:<key>) up to 99999 and drops unknown ratings', () => {
    expect(cleanPractice({ 'xp:atk': 120.6, 'xp:sta': 1e7, 'xp:luck': 50, 'xp:def': -1, 'pass:easy': 3 }))
      .toEqual({ 'pass:easy': 3, 'xp:atk': 121, 'xp:sta': 99999 })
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
    expect(cleanTeamSet({ teams: [{ name: 'X', kit: 'royal', beach: [3, 1], players: [] }] })?.teams[0]).toMatchObject({ beach: [3, 1] })
    expect(cleanTeamSet({ teams: [{ name: 'X', kit: 'royal', libero: { name: 'LEE', num: 140, sex: 'M', x: 1 }, players: [] }] })?.teams[0]?.libero).toEqual({ name: 'LEE', num: 99, sex: 'M' })
    expect(cleanTeamSet({ teams: [{ name: 'X', kit: 'royal', libero: 'nope', players: [] }] })?.teams[0]).not.toHaveProperty('libero')
    expect(cleanTeamSet({ teams: [], at: 1796500000000 })?.at).toBe(1796500000000) // when saved: the newer copy wins
    for (const bad of [-1, 'x', NaN, 0]) expect(cleanTeamSet({ teams: [], at: bad })).not.toHaveProperty('at')
    for (const bad of [[2, 2], [0, 6], [1], 'x', [0.5, 1]]) expect(cleanTeamSet({ teams: [{ name: 'X', kit: 'royal', beach: bad, players: [] }] })?.teams[0]).not.toHaveProperty('beach')
    expect(cleanTeamSet({ teams: [{ name: 'X', kit: 'royal', players: [{ name: 'A', num: 1, sex: 'F' }, { name: 'B', num: 2, sex: 'x' }, { name: 'C', num: 3, sex: 'M' }] }] })?.teams[0]?.players)
      .toEqual([{ name: 'A', num: 1, sex: 'F' }, { name: 'B', num: 2 }, { name: 'C', num: 3, sex: 'M' }])
    expect(cleanTeamSet({ teams: [{ name: 'PANCAKES', kit: 'royal', city: 'Toronto', players: [] }] })?.teams[0]).toMatchObject({ city: 'Toronto' })
    expect(cleanTeamSet({ teams: [{ name: 'X', kit: 'royal', city: '', players: [] }] })?.teams[0]).not.toHaveProperty('city')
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

describe('cleanTeamSet saved teams', () => {
  const team = (name: string) => ({ name, kit: 'royal', country: null, players: [{ name: 'LEE', num: 7 }] })
  it('keeps up to eight named saved teams', () => {
    const out = cleanTeamSet({ teams: [team('A'), team('B')], saved: Array.from({ length: 10 }, (_, i) => team(`T${i}`)) })
    expect(out?.saved).toHaveLength(8)
    expect(out?.saved?.[0]).toEqual({ name: 'T0', kit: 'royal', country: null, players: [{ name: 'LEE', num: 7 }] })
  })
  it('drops unnamed or malformed saved teams', () => {
    expect(cleanTeamSet({ teams: [], saved: [team(''), 'x', null, team('OK')] })?.saved).toEqual([team('OK')])
  })
  it('leaves saved out when none were sent', () => {
    expect(cleanTeamSet({ teams: [team('A')] })).not.toHaveProperty('saved')
  })
})

describe('cleanPractice variants', () => {
  it('keeps the tip, roll and curving serve drills', () => {
    expect(cleanPractice({ 'tip:easy': 3, 'roll:hard': 2, 'curve:normal': 5, 'smash:easy': 4 })).toEqual({ 'tip:easy': 3, 'roll:hard': 2, 'curve:normal': 5 })
  })
  it('keeps the set, hit and serve-type drills', () => {
    expect(cleanPractice({ 'setQuick:easy': 4, 'setPipe:hard': 1, 'line:normal': 6, 'cut:easy': 2, 'float:hard': 3, 'jump:easy': 7, 'setFake:easy': 9 }))
      .toEqual({ 'setQuick:easy': 4, 'setPipe:hard': 1, 'line:normal': 6, 'cut:easy': 2, 'float:hard': 3, 'jump:easy': 7 })
  })
})

describe('jerseyNumber', () => {
  it('takes whole numbers 0-99 only', () => {
    expect(jerseyNumber('7')).toBe(7)
    expect(jerseyNumber(' 23 ')).toBe(23)
    expect(jerseyNumber('100')).toBeNull()
    expect(jerseyNumber('7a')).toBeNull()
    expect(jerseyNumber(null)).toBeNull()
  })
})

describe('fielddayRoster', () => {
  const names = new Map<string, string | null>([['u1', 'Sam Lee'], ['u2', 'Jo Park'], ['u3', 'Ava Stone'], ['u4', null]])
  const numbers = new Map<string, string | null>([['u1', '7'], ['u3', 'ten']])
  it('captain first, coaches out, short names, card numbers, you marked', () => {
    const out = fielddayRoster([
      { user_id: 'u3', role: 'player' }, { user_id: 'u2', role: 'coach' }, { user_id: 'u1', role: 'captain' },
      { user_id: null, role: 'player' }, { user_id: 'u4', role: 'player' }, { user_id: 'u3', role: 'player' },
    ], names, numbers, 'u3')
    expect(out).toEqual([
      { name: 'Sam L.', num: 7, you: false },
      { name: 'Ava S.', num: null, you: true },
      { name: 'Player', num: null, you: false },
    ])
  })
})

describe('isOurStorageUrl', () => {
  const SB = 'https://abc.supabase.co'
  it('accepts public files in our own storage only', () => {
    expect(isOurStorageUrl('https://abc.supabase.co/storage/v1/object/public/team-logos/o/t/logo.webp', SB)).toBe(true)
    expect(isOurStorageUrl('https://evil.example/storage/v1/object/public/x.png', SB)).toBe(false)
    expect(isOurStorageUrl('http://abc.supabase.co/storage/v1/object/public/x.png', SB)).toBe(false)
    expect(isOurStorageUrl('https://abc.supabase.co/storage/v1/object/sign/x.png', SB)).toBe(false)
    expect(isOurStorageUrl('https://u:p@abc.supabase.co/storage/v1/object/public/x.png', SB)).toBe(false)
    expect(isOurStorageUrl('not a url', SB)).toBe(false)
    expect(isOurStorageUrl('https://abc.supabase.co/storage/v1/object/public/x.png', undefined)).toBe(false)
  })
})

describe('cleanTeamSet logos', () => {
  it('keeps a Fieldday team id as the logo and drops anything else', () => {
    const id = '0b6c2f0e-6a8b-4f53-9d4e-6f1b2c3d4e5f'
    const out = cleanTeamSet({ teams: [{ name: 'A', kit: 'k', players: [], logo: id }, { name: 'B', kit: 'k', players: [], logo: 'https://x/y.png' }] })
    expect(out?.teams[0]?.logo).toBe(id)
    expect(out?.teams[1] && 'logo' in out.teams[1]).toBe(false)
  })
})

describe('cleanTour', () => {
  const team = (n: number) => ({ name: `T${n}`, kit: 'brazil', country: 'brazil', str: 0.7, players: [{ name: 'SILVA', num: 4 }] })
  const tour = () => ({ v: 1, at: 123, court: 'beach', match: 'standard', year: 2026, teams: [{ ...team(0), you: true }, ...[1, 2, 3, 4, 5, 6, 7].map(team)],
    games: [{ a: 0, b: 1, sa: 2, sb: 1, stage: 'pool' }], round: 1, stage: 'pool', place: null, hack: 'x' })
  it('keeps a tournament and drops unknown keys', () => {
    const t = cleanTour(tour())!
    expect(t.court).toBe('beach'); expect(t.at).toBe(123); expect('hack' in t).toBe(false)
    expect((t.teams as { you?: boolean }[])[0].you).toBe(true)
    expect(t.games).toEqual([{ a: 0, b: 1, sa: 2, sb: 1, stage: 'pool' }])
  })
  it('keeps the knockouts', () => {
    const t = cleanTour({ ...tour(), stage: 'semi', round: 3, ko: { semis: [[0, 5], [4, 1]], mySemi: 5 } })!
    expect(t.ko).toEqual({ semis: [[0, 5], [4, 1]], mySemi: 5 })
  })
  it('keeps an ended mark', () => expect(cleanTour({ v: 1, ended: true, at: 99, teams: 'x' })).toEqual({ v: 1, ended: true, at: 99 }))
  it('refuses the wrong shape', () => {
    expect(cleanTour({ ...tour(), teams: [team(0)] })).toBeNull()
    expect(cleanTour({ ...tour(), games: [{ a: 0, b: 9, sa: 2, sb: 0, stage: 'pool' }] })).toBeNull()
    expect(cleanTour({ ...tour(), stage: 'party' })).toBeNull()
    expect(cleanTour({ ...tour(), v: 2 })).toBeNull()
    expect(cleanTour(null)).toBeNull()
  })
})

describe('cleanCups', () => {
  it('keeps gold banners, six at most', () => {
    const cup = { placement: 'gold', color: '#ff0000', team: 'KABOOM', event: 'KABOOM Cup', org: 'Indoor · 8 nations', year: 2026, extra: 1 }
    expect(cleanCups([cup])).toEqual([{ placement: 'gold', color: '#ff0000', team: 'KABOOM', event: 'KABOOM Cup', org: 'Indoor · 8 nations', year: 2026 }])
    expect(cleanCups(Array(9).fill(cup))!.length).toBe(6)
    expect(cleanCups([{ ...cup, placement: 'silver' }, { ...cup, color: 'red' }])).toEqual([{ placement: 'gold', color: null, team: 'KABOOM', event: 'KABOOM Cup', org: 'Indoor · 8 nations', year: 2026 }])
    expect(cleanCups('x')).toBeNull()
  })
})

describe('rankedTier', () => {
  it('is a placement match for the first five', () => {
    expect(rankedTier(1400, 0)).toBe('Placement 0 of 5')
    expect(rankedTier(1400, 4)).toBe('Placement 4 of 5')
  })
  it('follows the rating after that', () => {
    expect(rankedTier(1000, 5)).toBe('Bronze')
    expect(rankedTier(1050, 9)).toBe('Silver')
    expect(rankedTier(1149, 9)).toBe('Silver')
    expect(rankedTier(1150, 9)).toBe('Gold')
    expect(rankedTier(1374, 9)).toBe('Platinum')
    expect(rankedTier(1499, 9)).toBe('Diamond')
    expect(rankedTier(2200, 9)).toBe('Champion')
    expect(rankedTier(100, 9)).toBe('Bronze')
  })
})
describe('ratingChangeFor', () => {
  it('reads one player out of the change', () => {
    expect(ratingChangeFor({ a: 16, b: -16 }, 'a')).toBe(16)
    expect(ratingChangeFor({ a: 16, b: -16 }, 'b')).toBe(-16)
  })
  it('is null for a capped pair, a string answer or a stranger', () => {
    expect(ratingChangeFor({ capped: true }, 'a')).toBeNull()
    expect(ratingChangeFor('disputed', 'a')).toBeNull()
    expect(ratingChangeFor(null, 'a')).toBeNull()
    expect(ratingChangeFor({ a: 16 }, 'c')).toBeNull()
  })
})

describe('ranked seasons', () => {
  it('keys by UTC month', () => {
    expect(seasonKey(new Date('2026-12-31T23:30:00Z'))).toBe('2026-12')
    expect(seasonKey(new Date('2027-01-01T00:00:00Z'))).toBe('2027-01')
  })
  it('labels a season', () => {
    expect(seasonLabel('2026-12')).toBe('December 2026')
    expect(seasonLabel('2027-01')).toBe('January 2027')
    expect(seasonLabel('2027-13')).toBe('')
    expect(seasonLabel('nope')).toBe('')
  })
  it('resets halfway back to 1000', () => {
    expect(seasonReset(1400)).toBe(1200)
    expect(seasonReset(800)).toBe(900)
    expect(seasonReset(1000)).toBe(1000)
  })
  it('cleans the history, newest first, with each season\'s best tier', () => {
    const h = cleanSeasons([{ s: '2026-11', rating: 1120, peak: 1180, wins: 9, losses: 4 }, { s: '2026-12', rating: 1300, peak: 1390, wins: 12, losses: 3 }, { s: 'bad' }, null])
    expect(h.map((x) => x.s)).toEqual(['2026-12', '2026-11'])
    expect(h[0].tier).toBe('Diamond')
    expect(h[1].tier).toBe('Gold')
    expect(cleanSeasons('x')).toEqual([])
  })
})

describe('free flight', () => {
  const run = (n: number, dt = 0.12) => ({ dt, s: Array.from({ length: n * 4 }, (_, i) => (i % 4 === 3 ? 1.234 : i * 0.37)), sp: [0, 3.2, 7.9] })
  it('knows the venues and sane times', () => {
    expect(isFlightVenue('orb')).toBe(true)
    expect(isFlightVenue('river')).toBe(true)
    expect(isFlightVenue('moon')).toBe(false)
    expect(flightMs(22950.4)).toBe(22950)
    expect(flightMs(1200)).toBeNull()
    expect(flightMs(Number.NaN)).toBeNull()
  })
  it('keeps a run that matches its time, rounded', () => {
    const g = cleanGhost(run(101), 12_000)
    expect(g?.s.length).toBe(404)
    expect(g?.s[3]).toBe(1.23)
    expect(g?.sp).toEqual([0, 3.2, 7.9])
  })
  it('refuses runs that are too short, too long, out of order or not numbers', () => {
    expect(cleanGhost(run(20), 12_000)).toBeNull()
    expect(cleanGhost(run(300), 12_000)).toBeNull()
    expect(cleanGhost({ ...run(101), sp: [0, 5, 3] }, 12_000)).toBeNull()
    expect(cleanGhost({ ...run(101), s: [...run(101).s.slice(0, 403), 'x'] }, 12_000)).toBeNull()
    expect(cleanGhost({ ...run(101), dt: 2 }, 12_000)).toBeNull()
    expect(cleanGhost(null, 12_000)).toBeNull()
  })
})
