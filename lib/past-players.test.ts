import { describe, expect, it } from 'vitest'
import { likePattern, maskEmail, pickPastPlayers } from './past-players'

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
})
