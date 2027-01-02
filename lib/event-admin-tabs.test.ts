import { existsSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { currentEventTab, eventTabGroups } from './event-admin-tabs'

const all = { invites: true, finances: true }
const labels = (type: string, opts = all) => eventTabGroups('E', type, opts).map((g) => `${g.group}: ${g.tabs.map((t) => t.label).join(', ')}`)

describe('event admin tabs', () => {
  it('each type gets its own pages', () => {
    expect(labels('league')).toEqual([
      'Setup: Overview, Registrations, Divisions, Pools, Teams',
      'Game day: Schedule, Check-in, Display',
      'Results: Standings, Stats, Bracket',
      'Promote: Promotions, Merchandise, Sponsors, Media',
      'Money: Finances',
    ])
    expect(labels('tournament')[0]).toBe('Setup: Overview, Registrations, Pools, Teams')
    expect(labels('drop_in', { invites: false, finances: false })).toEqual([
      'Setup: Overview, Registrations, Sessions',
      'Game day: Check-in',
      'Promote: Promotions, Merchandise, Sponsors, Media',
    ])
    expect(labels('pickup')[0]).toBe('Setup: Overview, Registrations, Sessions, Invites')
  })
  it('every tab is a page', () => {
    for (const type of ['league', 'drop_in', 'other']) {
      for (const tab of eventTabGroups('[id]', type, all).flatMap((g) => g.tabs)) {
        expect(existsSync(`app/(org)${tab.href}/page.tsx`), tab.href).toBe(true)
      }
    }
  })
  it('lights the page being looked at, sub-pages included', () => {
    const groups = eventTabGroups('E', 'league', all)
    const at = (path: string) => { const c = currentEventTab(groups, path); return `${c.group.group}/${c.tab.label}` }
    expect(at('/admin/events/E')).toBe('Setup/Overview')
    expect(at('/admin/events/E/bracket')).toBe('Results/Bracket')
    expect(at('/admin/events/E/schedule/print')).toBe('Game day/Schedule')
    expect(at('/admin/events/E/edit')).toBe('Setup/Overview')
  })
})
