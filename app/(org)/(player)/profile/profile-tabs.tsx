'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { PROFILE_TABS, type ProfileTab } from './tabs'

/**
 * The Me page in four parts. Every part stays mounted (only hidden), so
 * switching tabs never loses something typed but not saved.
 */
export function ProfileTabs({ initial, panels }: { initial: ProfileTab; panels: Record<ProfileTab, ReactNode> }) {
  const [active, setActive] = useState(initial)
  const list = useRef<HTMLDivElement>(null)

  // Older alerts and emails link to /profile#bio; the server never sees the hash.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (window.location.hash === '#bio') setActive('card')
  }, [])

  function pick(tab: ProfileTab, focus = false) {
    setActive(tab)
    // The address follows the tab without a page load, so Back and a refresh land on it.
    window.history.replaceState(window.history.state, '', tab === 'details' ? '/profile' : `/profile?tab=${tab}`)
    const el = list.current?.querySelector<HTMLElement>(`#profile-tab-${tab}`)
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (focus) el?.focus()
  }

  return (
    <>
      <div
        ref={list}
        role="tablist"
        aria-label="Your profile"
        className="mb-6 flex gap-1 overflow-x-auto border-b border-gray-200 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onKeyDown={(e) => {
          const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
          if (!step) return
          e.preventDefault()
          const at = PROFILE_TABS.findIndex((t) => t.key === active)
          pick(PROFILE_TABS[(at + step + PROFILE_TABS.length) % PROFILE_TABS.length].key, true)
        }}
      >
        {PROFILE_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`profile-tab-${t.key}`}
            aria-selected={active === t.key}
            aria-controls={`profile-panel-${t.key}`}
            tabIndex={active === t.key ? 0 : -1}
            onClick={() => pick(t.key)}
            className={`press shrink-0 whitespace-nowrap min-h-11 px-2.5 sm:px-4 -mb-px border-b-2 text-sm font-semibold ${
              active === t.key ? 'border-brand-primary text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {PROFILE_TABS.map((t) => (
        <div key={t.key} role="tabpanel" id={`profile-panel-${t.key}`} aria-labelledby={`profile-tab-${t.key}`} hidden={active !== t.key} className="space-y-6">
          {panels[t.key]}
        </div>
      ))}
    </>
  )
}
