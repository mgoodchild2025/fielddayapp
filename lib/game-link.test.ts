import { describe, expect, it } from 'vitest'
import { isOwnGameLink } from './game-link'

const origin = 'https://kaboom.fielddayapp.ca'

describe('isOwnGameLink', () => {
  it('takes the game on this site, relative or absolute', () => {
    expect(isOwnGameLink('/rally-point', origin)).toBe(true)
    expect(isOwnGameLink('/rally-point/', origin)).toBe(true)
    expect(isOwnGameLink('/rally-point?x=1#y', origin)).toBe(true)
    expect(isOwnGameLink('https://kaboom.fielddayapp.ca/rally-point', origin)).toBe(true)
  })
  it('leaves everything else alone', () => {
    expect(isOwnGameLink('https://fielddayapp.ca/rally-point', origin)).toBe(false)
    expect(isOwnGameLink('/rally-pointless', origin)).toBe(false)
    expect(isOwnGameLink('/rally-point-sw.js', origin)).toBe(false)
    expect(isOwnGameLink('/events', origin)).toBe(false)
    expect(isOwnGameLink('', origin)).toBe(false)
    expect(isOwnGameLink(null, origin)).toBe(false)
    expect(isOwnGameLink('http://[bad', origin)).toBe(false)
  })
})
