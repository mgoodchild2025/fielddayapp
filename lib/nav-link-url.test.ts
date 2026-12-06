import { describe, expect, it } from 'vitest'
import { navLinkUrl } from './nav-link-url'

describe('navLinkUrl', () => {
  it('keeps web addresses', () => {
    expect(navLinkUrl('https://instagram.com/kaboom')).toBe('https://instagram.com/kaboom')
    expect(navLinkUrl('  http://example.com/x  ')).toBe('http://example.com/x')
  })
  it('accepts a path on this site', () => {
    expect(navLinkUrl('/rally-point')).toBe('/rally-point')
    expect(navLinkUrl('/events?x=1#y')).toBe('/events?x=1#y')
  })
  it('stores a full address on the site being edited as its path', () => {
    expect(navLinkUrl('https://kaboom.fielddayapp.ca/rally-point', 'kaboom.fielddayapp.ca')).toBe('/rally-point')
    expect(navLinkUrl('https://KABOOM.fielddayapp.ca/', 'kaboom.fielddayapp.ca')).toBe('/')
    expect(navLinkUrl('https://other.fielddayapp.ca/rally-point', 'kaboom.fielddayapp.ca')).toBe('https://other.fielddayapp.ca/rally-point')
  })
  it('refuses anything else', () => {
    for (const bad of ['', 'javascript:alert(1)', '//evil.com', '/\\evil.com', '/\tx', 'example.com', 'ftp://x', 'https://']) {
      expect(navLinkUrl(bad)).toBeNull()
    }
  })
})
