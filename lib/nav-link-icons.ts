/**
 * Icons an org admin can pick for a custom navigation link (Admin → Settings
 * → Navigation). Stored as the key in `org_nav_links.icon`; null = the
 * default for the link's type (a page for a document, an arrow for a URL).
 * Pure; the drawings are in components/layout/nav-link-icon.tsx. Tested.
 * Add new ones at the end of a group; keys are stored, never rename one.
 */
export const NAV_LINK_ICONS = [
  { key: 'game', label: 'Game' },
  { key: 'joystick', label: 'Joystick' },
  { key: 'volleyball', label: 'Volleyball' },
  { key: 'trophy', label: 'Trophy' },
  { key: 'medal', label: 'Medal' },
  { key: 'goal', label: 'Goal' },
  { key: 'fitness', label: 'Fitness' },
  { key: 'flag', label: 'Flag' },
  { key: 'calendar', label: 'Calendar' },
  { key: 'ticket', label: 'Ticket' },
  { key: 'users', label: 'People' },
  { key: 'shirt', label: 'Jersey' },
  { key: 'video', label: 'Video' },
  { key: 'tv', label: 'TV' },
  { key: 'camera', label: 'Camera' },
  { key: 'image', label: 'Photos' },
  { key: 'music', label: 'Music' },
  { key: 'megaphone', label: 'News' },
  { key: 'newspaper', label: 'Newsletter' },
  { key: 'chat', label: 'Chat' },
  { key: 'mail', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'map', label: 'Location' },
  { key: 'globe', label: 'Website' },
  { key: 'link', label: 'Link' },
  { key: 'external', label: 'Open elsewhere' },
  { key: 'document', label: 'Document' },
  { key: 'book', label: 'Rules' },
  { key: 'clipboard', label: 'Sign-up' },
  { key: 'info', label: 'Info' },
  { key: 'help', label: 'Help' },
  { key: 'heart', label: 'Heart' },
  { key: 'star', label: 'Star' },
  { key: 'gift', label: 'Gift' },
  { key: 'store', label: 'Store' },
] as const

export type NavLinkIconKey = (typeof NAV_LINK_ICONS)[number]['key']

const KEYS = new Set<string>(NAV_LINK_ICONS.map((i) => i.key))

/** A stored/sent value as an icon key, or null (anything unknown = the default). */
export function navLinkIconKey(value: unknown): NavLinkIconKey | null {
  return typeof value === 'string' && KEYS.has(value) ? (value as NavLinkIconKey) : null
}

/** The icon a link shows: its own pick, else its type's default. */
export function navLinkIconFor(link: { icon?: string | null; link_type: string }): NavLinkIconKey {
  return navLinkIconKey(link.icon) ?? (link.link_type === 'document' ? 'document' : 'external')
}
