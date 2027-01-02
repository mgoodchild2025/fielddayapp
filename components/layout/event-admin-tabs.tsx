'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { confirmLeaveIfUnsaved } from '@/components/ui/use-unsaved-changes'
import { currentEventTab, eventTabGroups } from '@/lib/event-admin-tabs'

/**
 * An event's admin pages in two levels: the job (Setup, Game day, …), then its
 * pages. All sixteen in one strip ran off the side of the screen. Phones keep
 * one grouped select.
 */
export function EventAdminTabs({ leagueId, eventType, pickupJoinPolicy = 'public', hasFinances = false }: {
  leagueId: string
  eventType: string
  pickupJoinPolicy?: string
  hasFinances?: boolean
}) {
  const pathname = usePathname()
  const router = useRouter()
  const groups = eventTabGroups(leagueId, eventType, { invites: pickupJoinPolicy === 'private', finances: hasFinances })
  const current = currentEventTab(groups, pathname)

  return (
    <>
      <div className="md:hidden mb-6 relative">
        <select
          aria-label="Event section"
          value={current.tab.href}
          onChange={async (e) => {
            const href = e.target.value
            // A select can't be intercepted like a link: ask about unsaved edits here.
            if (await confirmLeaveIfUnsaved()) router.push(href)
          }}
          className="w-full appearance-none border rounded-lg px-3 py-2.5 pr-8 text-sm font-medium bg-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-brand-primary focus:ring-offset-0"
        >
          {groups.map(({ group, tabs }) => (
            <optgroup key={group} label={group}>
              {tabs.map((tab) => <option key={tab.href} value={tab.href}>{tab.label}</option>)}
            </optgroup>
          ))}
        </select>
        <div className="pointer-events-none absolute inset-y-0 right-3 flex items-center">
          <svg className="w-4 h-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </div>

      <div className="hidden md:block mb-6">
        {/* A group opens its first page. */}
        <nav aria-label="Event areas" className="inline-flex flex-wrap gap-1 rounded-lg bg-gray-100 p-1">
          {groups.map((g) => {
            const on = g.group === current.group.group
            return (
              <Link
                key={g.group}
                href={g.tabs[0].href}
                aria-current={on ? 'true' : undefined}
                className={`press inline-flex items-center min-h-9 rounded-md px-4 text-sm font-semibold ${on ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
              >
                {g.group}
              </Link>
            )
          })}
        </nav>
        <nav aria-label={`${current.group.group} pages`} className="mt-2 flex flex-wrap border-b">
          {current.group.tabs.map((tab) => {
            const on = tab.href === current.tab.href
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={on ? 'page' : undefined}
                className={`shrink-0 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
                  on ? 'border-brand-primary text-brand-ink' : 'border-transparent text-gray-500 hover:text-gray-800'
                }`}
              >
                {tab.label}
              </Link>
            )
          })}
        </nav>
      </div>
    </>
  )
}
