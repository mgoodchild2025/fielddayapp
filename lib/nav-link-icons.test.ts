import { describe, expect, it } from 'vitest'
import { NAV_LINK_ICONS, navLinkIconKey, navLinkIconFor } from './nav-link-icons'

describe('nav link icons', () => {
  it('keys are unique and include a game icon', () => {
    const keys = NAV_LINK_ICONS.map((i) => i.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toContain('game')
  })
  it('only known keys are accepted', () => {
    expect(navLinkIconKey('game')).toBe('game')
    expect(navLinkIconKey('nope')).toBeNull()
    expect(navLinkIconKey(null)).toBeNull()
    expect(navLinkIconKey(7)).toBeNull()
  })
  it('a link without a pick keeps its type default', () => {
    expect(navLinkIconFor({ icon: null, link_type: 'document' })).toBe('document')
    expect(navLinkIconFor({ icon: null, link_type: 'url' })).toBe('external')
    expect(navLinkIconFor({ icon: 'bogus', link_type: 'url' })).toBe('external')
    expect(navLinkIconFor({ icon: 'trophy', link_type: 'document' })).toBe('trophy')
  })
})
