import { describe, expect, it } from 'vitest'
import { newestPerName, planCarryOver, teamLogoPath, type PastTeam } from './team-carryover'

const team = (id: string, name: string, playedAt: string): PastTeam => ({
  id, name, color: null, logoUrl: null, eventName: id, playedAt, playerCount: 0, captainUserId: null, captainName: null,
})

describe('team carry-over', () => {
  it('reads our own logo path for that team only', () => {
    const url = 'https://x.supabase.co/storage/v1/object/public/team-logos/org1/team1/logo.webp?t=123'
    expect(teamLogoPath(url, 'org1', 'team1')).toBe('org1/team1/logo.webp')
    expect(teamLogoPath(url, 'org1', 'team2')).toBeNull()
    expect(teamLogoPath(url, 'org2', 'team1')).toBeNull()
    expect(teamLogoPath('https://elsewhere.com/logo.png', 'org1', 'team1')).toBeNull()
    expect(teamLogoPath('https://x/team-logos/org1/team1/../team9/logo.webp', 'org1', 'team1')).toBeNull()
    expect(teamLogoPath(null, 'org1', 'team1')).toBeNull()
  })

  it('a team played over several seasons shows once, newest', () => {
    const out = newestPerName([team('a', 'Pancakes', '2025-09-01'), team('b', 'pancakes ', '2026-09-01'), team('c', 'Net Results', '2026-01-01')])
    expect(out.map((t) => t.id)).toEqual(['b', 'c'])
  })

  it('plans the roster: skips the new captain, dedupes, captains first, respects room', () => {
    const members = [
      { userId: 'me', name: 'Matt', email: 'm@x.com', role: 'captain' },
      { userId: 'u2', name: 'Zed', email: 'z@x.com', role: 'player' },
      { userId: 'u3', name: 'Ann', email: 'a@x.com', role: 'player' },
      { userId: 'u4', name: null, email: 'coach@x.com', role: 'coach' },
      { userId: 'u3', name: 'Ann', email: 'a@x.com', role: 'player' },
      { userId: 'u5', name: 'Odd', email: null, role: 'mascot' },
    ]
    expect(planCarryOver(members, new Set(['me']), 50)).toEqual([
      { userId: 'u4', name: 'coach', email: 'coach@x.com', role: 'coach' },
      { userId: 'u3', name: 'Ann', email: 'a@x.com', role: 'player' },
      { userId: 'u5', name: 'Odd', email: null, role: 'player' },
      { userId: 'u2', name: 'Zed', email: 'z@x.com', role: 'player' },
    ])
    expect(planCarryOver(members, new Set(['me']), 2)).toHaveLength(2)
    expect(planCarryOver(members, new Set(), -3)).toEqual([])
  })
})
