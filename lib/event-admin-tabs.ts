export interface EventTab { label: string; href: string }
export interface EventTabGroup { group: string; tabs: EventTab[] }

/** An event's admin pages by job. Every page belongs to one group; the event's type decides which it has. */
const GROUPS: { group: string; tabs: { label: string; path: string; only?: string[] }[] }[] = [
  {
    group: 'Setup',
    tabs: [
      { label: 'Overview', path: '' },
      { label: 'Registrations', path: '/registrations' },
      { label: 'Sessions', path: '/sessions', only: ['pickup', 'drop_in'] },
      { label: 'Invites', path: '/invites', only: ['pickup', 'drop_in'] },
      { label: 'Divisions', path: '/divisions', only: ['league'] },
      { label: 'Pools', path: '/pools', only: ['league', 'tournament'] },
      { label: 'Teams', path: '/teams', only: ['league', 'tournament', 'other'] },
    ],
  },
  {
    group: 'Game day',
    tabs: [
      { label: 'Schedule', path: '/schedule', only: ['league', 'tournament', 'other'] },
      { label: 'Check-in', path: '/checkin', only: ['league', 'tournament', 'pickup', 'drop_in'] },
      { label: 'Display', path: '/display', only: ['league', 'tournament'] },
    ],
  },
  {
    group: 'Results',
    tabs: [
      { label: 'Standings', path: '/standings', only: ['league', 'tournament'] },
      { label: 'Stats', path: '/stats', only: ['league', 'tournament'] },
      { label: 'Bracket', path: '/bracket', only: ['league', 'tournament'] },
    ],
  },
  {
    group: 'Promote',
    tabs: [
      { label: 'Promotions', path: '/promote' },
      { label: 'Merchandise', path: '/merchandise' },
      { label: 'Sponsors', path: '/sponsors', only: ['league', 'tournament', 'pickup', 'drop_in'] },
      { label: 'Media', path: '/media' },
    ],
  },
  { group: 'Money', tabs: [{ label: 'Finances', path: '/finances' }] },
]

const TYPES = ['league', 'tournament', 'pickup', 'drop_in']

export function eventTabGroups(leagueId: string, eventType: string, opts: { invites: boolean; finances: boolean }): EventTabGroup[] {
  const type = TYPES.includes(eventType) ? eventType : 'other'
  return GROUPS.map(({ group, tabs }) => ({
    group,
    tabs: tabs
      .filter((t) => (!t.only || t.only.includes(type)) && (t.path !== '/invites' || opts.invites) && (t.path !== '/finances' || opts.finances))
      .map((t) => ({ label: t.label, href: `/admin/events/${leagueId}${t.path}` })),
  })).filter((g) => g.tabs.length > 0)
}

/** The page being looked at: the longest address the path sits under, else the first (Overview, whose sub-pages have no tab). */
export function currentEventTab(groups: EventTabGroup[], pathname: string): { group: EventTabGroup; tab: EventTab } {
  let best = { group: groups[0], tab: groups[0].tabs[0] }
  for (const group of groups) {
    for (const tab of group.tabs) {
      if ((pathname === tab.href || pathname.startsWith(`${tab.href}/`)) && tab.href.length > best.tab.href.length) best = { group, tab }
    }
  }
  return best
}
