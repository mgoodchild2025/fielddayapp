import { describe, expect, it } from 'vitest'
import { clubKitColours, pickHomeOrg } from './rally-club'

describe('clubKitColours', () => {
  it('puts the primary on the shirt and the secondary on the shorts', () => {
    expect(clubKitColours('#E63946', '#1D3557')).toEqual({ j: '#e63946', s: '#1d3557', t: '#ffffff' })
  })
  it('falls back to dark shorts when the secondary is missing or the same', () => {
    expect(clubKitColours('#e63946', null)?.s).toBe('#15171c')
    expect(clubKitColours('#e63946', '#E63946')?.s).toBe('#15171c')
  })
  it('uses a dark trim on a light shirt', () => {
    expect(clubKitColours('#ffd400', '#000000')?.t).toBe('#15171c')
  })
  it('refuses anything that is not a colour', () => {
    expect(clubKitColours(null, '#000000')).toBeNull()
    expect(clubKitColours('red', '#000000')).toBeNull()
    expect(clubKitColours('#12345', '#000000')).toBeNull()
  })
})

describe('pickHomeOrg', () => {
  it('prefers the site the game was opened on when registered there', () => {
    expect(pickHomeOrg(['a', 'b'], 'b')).toBe('b')
  })
  it('else the newest registration', () => {
    expect(pickHomeOrg(['a', 'b'], 'c')).toBe('a')
    expect(pickHomeOrg(['a'], null)).toBe('a')
    expect(pickHomeOrg([], 'c')).toBeNull()
  })
})
