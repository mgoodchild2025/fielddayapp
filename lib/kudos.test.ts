import { describe, expect, it } from 'vitest'
import { isKudosKind, kudosOpen, summarizeKudos, kudosAlert, nextKudosGame, joinNames, groupReceivedKudos } from './kudos'

describe('kudos', () => {
  it('only the fixed kinds', () => {
    expect(isKudosKind('hustle')).toBe(true)
    expect(isKudosKind('red_card_risk')).toBe(true)
    expect(isKudosKind('<b>rude</b>')).toBe(false)
  })
  it('open from the start of the game for 3 days, never for cancelled games', () => {
    const at = '2026-11-25T23:00:00Z'
    const t = Date.parse(at)
    expect(kudosOpen(at, 'scheduled', t - 60_000)).toBe(false)
    expect(kudosOpen(at, 'completed', t + 60_000)).toBe(true)
    expect(kudosOpen(at, 'scheduled', t + 4 * 86_400_000)).toBe(false)
    expect(kudosOpen(at, 'cancelled', t + 60_000)).toBe(false)
  })
  it('summarises most first', () => {
    expect(summarizeKudos(['hustle', 'good_sport', 'hustle', 'great_play']).map((k) => `${k.emoji}${k.count}`))
      .toEqual(['🏃2', '💥1', '🤝1'])
  })
  it('alert wording', () => {
    expect(kudosAlert('Sam L.', 'clutch', true)).toEqual({ title: 'Sam L. gave you kudos: 🧊 Clutch', body: 'From the other team. That is some respect 👏' })
  })
})

describe('nextKudosGame', () => {
  const g = (gameId: string, at: string, done = false) => ({ gameId, opponent: gameId, at, done })
  it('goes forward first, then back to an earlier game, then nowhere', () => {
    const night = [g('c', '2026-11-28T03:00:00Z'), g('a', '2026-11-28T01:00:00Z'), g('b', '2026-11-28T02:00:00Z')]
    expect(nextKudosGame(night, 'a')?.gameId).toBe('b')
    expect(nextKudosGame(night, 'c')?.gameId).toBe('a')
    expect(nextKudosGame([g('a', '1', true), g('b', '2'), g('c', '3', true)], 'b')).toBeNull()
  })
})

describe('who gave kudos', () => {
  it('joins names', () => {
    expect(joinNames(['A'])).toBe('A')
    expect(joinNames(['A', 'B'])).toBe('A and B')
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B and C')
  })
  it('groups by kind, most first, names sorted', () => {
    expect(groupReceivedKudos([
      { kind: 'hustle', from: 'Sam L.' }, { kind: 'clutch', from: 'Jo P.' }, { kind: 'clutch', from: 'Ana R.' },
    ])).toEqual([
      { kind: 'clutch', emoji: '🧊', label: 'Clutch', from: ['Ana R.', 'Jo P.'] },
      { kind: 'hustle', emoji: '🏃', label: 'Hustle', from: ['Sam L.'] },
    ])
  })
})
