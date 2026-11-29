import { describe, expect, it } from 'vitest'
import { likePattern, maskEmail, matchRank, pickPastPlayers } from './past-players'

describe('past players', () => {
  it('one entry per player, newest event, excluded players dropped, sorted by name', () => {
    const rows = [
      { user_id: 'u1', created_at: '2025-01-01', name: 'Sam Lee', eventName: 'Winter 2025' },
      { user_id: 'u1', created_at: '2026-09-01', name: 'Sam Lee', eventName: 'Fall 2026' },
      { user_id: 'u2', created_at: '2026-01-01', name: 'Ana Ruiz', eventName: 'Winter 2026' },
      { user_id: 'u3', created_at: '2026-01-01', name: 'Jo Park', eventName: 'Winter 2026' },
      { user_id: null, created_at: '2026-01-01', name: 'Guest', eventName: 'Winter 2026' },
    ]
    expect(pickPastPlayers(rows, new Set(['u3']))).toEqual([
      { userId: 'u2', name: 'Ana Ruiz', lastEvent: 'Winter 2026' },
      { userId: 'u1', name: 'Sam Lee', lastEvent: 'Fall 2026' },
    ])
  })
  it('caps the list', () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ user_id: `u${i}`, created_at: '2026-01-01', name: `P ${i}`, eventName: null }))
    expect(pickPastPlayers(rows, new Set(), 8)).toHaveLength(8)
  })
  it('typed wildcards are literal', () => {
    expect(likePattern(' 50%_off ')).toBe('%50\\%\\_off%')
  })
  it('masks emails', () => {
    expect(maskEmail('sam.lee@gmail.com')).toBe('s•••@gmail.com')
    expect(maskEmail(null)).toBeNull()
    expect(maskEmail('weird')).toBe('•••')
  })
  it('names starting with what was typed come first, then a later word, then anywhere', () => {
    const names = ['Carly Sagermann', 'Chukwuma Okeke', 'Emma Dixon', 'Marcus Howell', 'Mathew Bruhn', 'Trista Maracle', 'Ryan Vriezema']
    const rows = names.map((n, i) => ({ user_id: `u${i}`, created_at: '2026-01-01', name: n, eventName: null }))
    expect(pickPastPlayers(rows, new Set(), 8, 'ma').map((p) => p.name)).toEqual([
      'Marcus Howell', 'Mathew Bruhn', 'Trista Maracle', 'Carly Sagermann', 'Chukwuma Okeke', 'Emma Dixon', 'Ryan Vriezema',
    ])
    // The cap keeps the best matches, not the first alphabetically.
    expect(pickPastPlayers(rows, new Set(), 2, 'ma').map((p) => p.name)).toEqual(['Marcus Howell', 'Mathew Bruhn'])
  })
  it('match rank ignores case and accents', () => {
    expect(matchRank('Émile Roy', 'emi')).toBe(0)
    expect(matchRank("Sam O'Neil", 'nei')).toBe(1)
    expect(matchRank('Mary-Jo Lee', 'jo')).toBe(1)
    expect(matchRank('Emma', 'mm')).toBe(2)
  })
})
