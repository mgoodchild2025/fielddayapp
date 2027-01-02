import {
  LayoutDashboard, Trophy, CreditCard, ShoppingBag, Users, ClipboardList, Image, Radio, Mail,
  PersonStanding, CalendarDays, TrendingUp, Timer, Handshake, TicketPercent, IdCard,
  type LucideIcon,
} from 'lucide-react'

export interface AdminMenuItem { label: string; href: string; icon: LucideIcon }
/** `title: null` = the items at the top, under no heading. */
export interface AdminMenuGroup { title: string | null; items: AdminMenuItem[] }

export const SETTINGS_HREF = '/admin/settings'

/**
 * The admin menu, grouped by job. Settings isn't in here: it's pinned at the
 * bottom of the menu so it never scrolls out of sight.
 */
export const ORG_ADMIN_MENU: AdminMenuGroup[] = [
  {
    title: null,
    items: [
      { label: 'Dashboard', href: '/admin/dashboard', icon: LayoutDashboard },
      { label: 'Calendar',  href: '/admin/calendar',  icon: CalendarDays },
    ],
  },
  {
    title: 'Events & teams',
    items: [
      { label: 'Events',    href: '/admin/events',    icon: Trophy },
      { label: 'Courtside', href: '/admin/courtside', icon: Timer },
      { label: 'Teams',     href: '/admin/teams',     icon: Users },
    ],
  },
  {
    title: 'People',
    items: [
      { label: 'Players',        href: '/admin/players',                     icon: PersonStanding },
      { label: 'Signed Waivers', href: '/admin/settings/waivers/signatures', icon: ClipboardList },
      { label: 'Messages',       href: '/admin/messages',                    icon: Mail },
    ],
  },
  {
    title: 'Money',
    items: [
      { label: 'Payments',       href: '/admin/payments',  icon: CreditCard },
      { label: 'Finances',       href: '/admin/finances',  icon: TrendingUp },
      { label: 'Discount Codes', href: '/admin/discounts', icon: TicketPercent },
      { label: 'Shop',           href: '/admin/shop',      icon: ShoppingBag },
    ],
  },
  {
    title: 'Website',
    items: [
      { label: 'Sponsors',           href: '/admin/sponsors', icon: Handshake },
      { label: 'Staff & Volunteers', href: '/admin/staff',    icon: IdCard },
      { label: 'Gallery',            href: '/admin/gallery',  icon: Image },
      { label: 'Go Live',            href: '/admin/live',     icon: Radio },
    ],
  },
]

const LEAGUE_ADMIN_HREFS = new Set([
  '/admin/events', '/admin/courtside', '/admin/teams', '/admin/players',
  '/admin/settings/waivers/signatures', '/admin/messages', '/admin/payments',
])

/** League admins run events: the same menu without the club-wide pages. */
export const LEAGUE_ADMIN_MENU: AdminMenuGroup[] = ORG_ADMIN_MENU
  .map((g) => ({ ...g, items: g.items.filter((i) => LEAGUE_ADMIN_HREFS.has(i.href)) }))
  .filter((g) => g.items.length > 0)

/**
 * One item is current: the longest href the path sits under. (Signed Waivers
 * lives at /admin/settings/waivers/…, so a plain prefix test lit Settings too.)
 */
export function currentMenuHref(menu: AdminMenuGroup[], pathname: string): string | null {
  return [...menu.flatMap((g) => g.items.map((i) => i.href)), SETTINGS_HREF]
    .filter((href) => pathname === href || pathname.startsWith(href + '/'))
    .reduce<string | null>((best, href) => (!best || href.length > best.length ? href : best), null)
}
