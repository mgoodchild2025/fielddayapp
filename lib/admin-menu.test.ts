import { existsSync, readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { currentMenuHref, LEAGUE_ADMIN_MENU, ORG_ADMIN_MENU } from './admin-menu'
import { SETTINGS_CATEGORIES } from './settings-categories'

const hrefs = (menu: typeof ORG_ADMIN_MENU) => menu.flatMap((g) => g.items.map((i) => i.href))
const pageOf = (href: string) => `app/(org)${href}/page.tsx`

describe('admin menu', () => {
  it('every menu item and settings page exists and is not just a redirect', () => {
    for (const href of [...hrefs(ORG_ADMIN_MENU), ...SETTINGS_CATEGORIES.map((c) => c.href)]) {
      expect(existsSync(pageOf(href)), href).toBe(true)
      expect(readFileSync(pageOf(href), 'utf8'), href).toContain('requireOrgMember')
    }
  })

  it('league admins only see pages that let them in', () => {
    expect(hrefs(LEAGUE_ADMIN_MENU)).toHaveLength(7)
    for (const href of hrefs(LEAGUE_ADMIN_MENU)) expect(readFileSync(pageOf(href), 'utf8'), href).toContain("'league_admin'")
  })

  it('no name means two things across the menu and Settings', () => {
    const labels = [...ORG_ADMIN_MENU.flatMap((g) => g.items.map((i) => i.label)), ...SETTINGS_CATEGORIES.map((c) => c.label)]
    expect(new Set(labels).size).toBe(labels.length)
  })

  it('lights one item: the most specific', () => {
    expect(currentMenuHref(ORG_ADMIN_MENU, '/admin/settings/waivers/signatures/abc')).toBe('/admin/settings/waivers/signatures')
    expect(currentMenuHref(ORG_ADMIN_MENU, '/admin/settings/waivers')).toBe('/admin/settings')
    expect(currentMenuHref(ORG_ADMIN_MENU, '/admin/events/1/sponsors')).toBe('/admin/events')
    expect(currentMenuHref(ORG_ADMIN_MENU, '/admin/livestream')).toBe(null)
  })
})
