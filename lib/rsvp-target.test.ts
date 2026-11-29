import { describe, expect, it } from 'vitest'
import { rsvpColumn, rsvpTargetId } from './rsvp-target'

describe('rsvp target', () => {
  it('games and playoff matches use their own column', () => {
    expect(rsvpColumn('game')).toBe('game_id')
    expect(rsvpColumn('match')).toBe('bracket_match_id')
  })
  it('a row belongs to whichever id it holds', () => {
    expect(rsvpTargetId({ game_id: 'g1', bracket_match_id: null })).toBe('g1')
    expect(rsvpTargetId({ game_id: null, bracket_match_id: 'm1' })).toBe('m1')
    expect(rsvpTargetId({})).toBeNull()
  })
})
