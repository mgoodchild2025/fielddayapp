import { ORG_ADMIN_MENU } from '@/lib/admin-menu'
import { SETTINGS_CATEGORIES, type SettingsCategory } from '@/lib/settings-categories'

/** Pages people look for in Settings that live in the admin menu. */
const ELSEWHERE: Record<string, { description: string; keywords: string }> = {
  '/admin/sponsors': { description: 'Club sponsors and their logos.', keywords: 'partners' },
  '/admin/staff': { description: 'The people on your home page.', keywords: 'team volunteers about us' },
  '/admin/discounts': { description: 'Promo codes for registrations and the shop.', keywords: 'coupon promo' },
  '/admin/settings/waivers/signatures': { description: 'Who has signed, and when.', keywords: 'waiver signatures liability' },
  '/admin/gallery': { description: 'Photos on your public gallery.', keywords: 'pictures images' },
}

const MENU_PAGES: SettingsCategory[] = ORG_ADMIN_MENU.flatMap((g) => g.items)
  .filter((i) => ELSEWHERE[i.href])
  .map((i) => ({ href: i.href, label: i.label, Icon: i.icon, ...ELSEWHERE[i.href] }))

/** Same words however they're written: "Time-zone", "timezone" and "time zone" all meet in the keywords. */
const words = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(Boolean)

/** Pages where every word typed starts a word on the page; pages named for it come first. */
export function searchSettings(query: string): SettingsCategory[] {
  const typed = words(query)
  if (typed.length === 0) return []
  const hits = (text: string) => {
    const have = words(text)
    return typed.every((w) => have.some((h) => h.startsWith(w)))
  }
  return [...SETTINGS_CATEGORIES, ...MENU_PAGES]
    .map((page) => ({ page, rank: hits(page.label) ? 0 : hits(`${page.label} ${page.description} ${page.keywords}`) ? 1 : 2 }))
    .filter((r) => r.rank < 2)
    .sort((a, b) => a.rank - b.rank)
    .map((r) => r.page)
}
