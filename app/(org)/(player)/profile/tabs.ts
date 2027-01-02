/** Shared by the page (server) and the tab bar (client). */
export const PROFILE_TABS = [
  { key: 'details', label: 'Details' },
  { key: 'card', label: 'Player card' },
  { key: 'notifications', label: 'Notifications' },
  { key: 'privacy', label: 'Privacy' },
] as const

export type ProfileTab = (typeof PROFILE_TABS)[number]['key']

export const profileTab = (value: unknown): ProfileTab =>
  PROFILE_TABS.find((t) => t.key === value)?.key ?? 'details'
