'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight, Search } from 'lucide-react'
import { EmptyState } from '@/components/ui/empty-state'
import { SETTINGS_GROUPS, type SettingsCategory } from '@/lib/settings-categories'
import { searchSettings } from '@/lib/settings-search'

function Pages({ items }: { items: SettingsCategory[] }) {
  return (
    <ul className="bg-white rounded-lg border divide-y divide-gray-100 overflow-hidden">
      {items.map(({ href, label, description, Icon }) => (
        <li key={href}>
          <Link href={href} className="flex items-center gap-3 px-4 py-3 min-h-14 hover:bg-gray-50 transition-colors">
            <span className="w-8 h-8 rounded-md bg-brand-primary/10 text-brand-ink flex items-center justify-center shrink-0">
              <Icon className="w-4 h-4" aria-hidden="true" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-medium text-gray-900">{label}</span>
              <span className="block text-xs text-gray-500 mt-0.5">{description}</span>
            </span>
            <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** Every settings page, grouped, with a search that also knows what's on each one. */
export function SettingsList() {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const found = searchSettings(query)

  return (
    <>
      <form role="search" className="relative mb-6" onSubmit={(e) => { e.preventDefault(); if (found[0]) router.push(found[0].href) }}>
        <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" aria-hidden="true" />
        <input
          type="search"
          aria-label="Search settings"
          placeholder="Search settings: time zone, Stripe, logo…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoComplete="off"
          className="w-full min-h-11 rounded-lg border bg-white pl-9 pr-3 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary"
        />
      </form>
      <p className="sr-only" aria-live="polite">{query.trim() ? `${found.length} ${found.length === 1 ? 'page' : 'pages'} found` : ''}</p>

      {query.trim() ? (
        found.length > 0
          ? <Pages items={found} />
          : <EmptyState icon={Search} title={`Nothing found for “${query.trim()}”`} hint="Try another word, or clear the search to see every page." />
      ) : (
        <div className="space-y-6">
          {SETTINGS_GROUPS.map((group) => (
            <section key={group.title} aria-labelledby={`settings-${group.title}`}>
              <h2 id={`settings-${group.title}`} className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-2 px-1">
                {group.title}
              </h2>
              <Pages items={group.items} />
            </section>
          ))}
        </div>
      )}
    </>
  )
}
