'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Settings, ArrowLeft, ChevronDown, CircleHelp, ExternalLink, Timer } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import type { OrgContext } from '@/lib/tenant'
import { cn } from '@/lib/utils'
import { Overlay } from '@/components/ui/overlay'
import { scrollBehavior } from '@/lib/motion'
import { OPEN_ADMIN_MENU } from '@/lib/nav-events'
import { currentMenuHref, LEAGUE_ADMIN_MENU, ORG_ADMIN_MENU, SETTINGS_HREF } from '@/lib/admin-menu'

const ROW = 'flex items-center gap-3 px-3 py-2.5 lg:py-1.5 rounded-md text-sm transition-colors'
const IDLE = 'opacity-70 hover:opacity-100 hover:bg-white/10'
const CURRENT = 'bg-white/15 font-semibold'

function SidebarContent({ org, role, onClose }: { org: OrgContext; role: string; onClose?: () => void }) {
  const pathname = usePathname()
  const menu = role === 'league_admin' ? LEAGUE_ADMIN_MENU : ORG_ADMIN_MENU
  const currentHref = currentMenuHref(menu, pathname)
  const listRef = useRef<HTMLElement>(null)

  // The menu can be taller than a small screen: keep the current item in view.
  useEffect(() => {
    // By hand: scrollIntoView would also move whatever holds the sliding drawer.
    const list = listRef.current
    const item = list?.querySelector('[aria-current]')
    if (!list || !item) return
    const box = list.getBoundingClientRect(), row = item.getBoundingClientRect()
    if (row.top < box.top) list.scrollTop -= box.top - row.top + 12
    else if (row.bottom > box.bottom - 56) list.scrollTop += row.bottom - box.bottom + 56 // clear of the More fade
  }, [currentHref])

  // Without a cue the list can end neatly between two rows, and the groups
  // below it (Website) look like they don't exist.
  const [moreBelow, setMoreBelow] = useState(false)
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const check = () => setMoreBelow(list.scrollTop + list.clientHeight < list.scrollHeight - 8)
    const sizes = new ResizeObserver(check) // also reports once on observe
    sizes.observe(list)
    list.addEventListener('scroll', check, { passive: true })
    return () => { sizes.disconnect(); list.removeEventListener('scroll', check) }
  }, [])

  return (
    <div className="flex flex-col h-full">
      <div className="p-5 border-b border-white/10 flex items-center justify-between">
        <div>
          <p className="text-xs uppercase tracking-widest opacity-75 mb-1">
            {role === 'league_admin' ? 'League Admin' : 'Admin'}
          </p>
          <p className="font-bold text-sm leading-tight" style={{ fontFamily: 'var(--brand-heading-font)' }}>{org.name}</p>
        </div>
        {onClose && (
          <button onClick={onClose} className="p-2 -mr-1 opacity-60 hover:opacity-100 transition-opacity lg:hidden" aria-label="Close menu">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      <nav ref={listRef} aria-label="Admin" className="flex-1 min-h-0 overflow-y-auto p-3">
        {menu.map((group, gi) => (
          <div key={group.title ?? 'top'} role="group" aria-label={group.title ?? undefined} className={cn('space-y-0.5', gi > 0 && 'mt-3 lg:mt-2')}>
            {group.title && (
              <p aria-hidden="true" className="px-3 pt-1 pb-0.5 text-xs font-semibold opacity-75">{group.title}</p>
            )}
            {group.items.map((item) => {
              const active = item.href === currentHref
              const Icon = item.icon
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onClose}
                  aria-current={active ? 'page' : undefined}
                  className={cn(ROW, active ? CURRENT : IDLE)}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {item.label}
                </Link>
              )
            })}
          </div>
        ))}
        {/* Last item of the list, kept away from Public site (they were mis-tapped side by side). */}
        <a
          href="https://docs.fielddayapp.ca"
          target="_blank"
          rel="noopener noreferrer"
          onClick={onClose}
          className={cn(ROW, IDLE, 'mt-3 lg:mt-2')}
        >
          <CircleHelp className="w-4 h-4 shrink-0" aria-hidden="true" />
          Help and guides
          <ExternalLink className="w-3.5 h-3.5 ml-auto opacity-60" aria-hidden="true" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </nav>

      <div className="relative px-3 py-2 border-t border-white/10">
        {moreBelow && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-full h-14 flex items-end justify-center pb-1"
            style={{ background: 'linear-gradient(to top, var(--brand-secondary) 35%, transparent)' }}
          >
            {/* For the eye and the thumb; the links themselves are all in the list. */}
            <button
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              onClick={() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: scrollBehavior() })}
              className="pointer-events-auto inline-flex items-center gap-1 min-h-8 px-3 rounded-full text-xs font-semibold opacity-80 hover:opacity-100"
            >
              More <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {role !== 'league_admin' && (
          <Link
            href={SETTINGS_HREF}
            onClick={onClose}
            aria-current={currentHref === SETTINGS_HREF ? 'page' : undefined}
            className={cn(ROW, currentHref === SETTINGS_HREF ? CURRENT : IDLE)}
          >
            <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
            Settings
          </Link>
        )}
        <Link href="/" onClick={onClose} className="press flex items-center gap-3 min-h-11 lg:min-h-9 px-3 rounded-md text-sm opacity-80 hover:opacity-100 hover:bg-white/10">
          <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
          Public site
        </Link>
      </div>
    </div>
  )
}

interface AdminSidebarProps { org: OrgContext; role: string }

export function AdminSidebar({ org, role }: AdminSidebarProps) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const pathname = usePathname()

  useEffect(() => { setMobileOpen(false) }, [pathname])

  // The phone tab bar's Admin button opens this drawer.
  useEffect(() => {
    const openMenu = () => setMobileOpen(true)
    window.addEventListener(OPEN_ADMIN_MENU, openMenu)
    return () => window.removeEventListener(OPEN_ADMIN_MENU, openMenu)
  }, [])

  useEffect(() => {
    document.documentElement.style.overflow = 'hidden'
    return () => { document.documentElement.style.overflow = '' }
  }, [])

  return (
    <>
      <aside
        className="hidden lg:flex print:hidden w-56 shrink-0 flex-col h-full overflow-y-auto"
        style={{ backgroundColor: 'var(--brand-secondary)', color: 'white' }}
      >
        <SidebarContent org={org} role={role} />
      </aside>

      <div
        className="lg:hidden print:hidden fixed top-0 left-0 right-0 z-30 h-14 flex items-center justify-between px-4 border-b border-white/10"
        style={{ backgroundColor: 'var(--brand-secondary)', color: 'white' }}
      >
        <span className="font-bold text-sm truncate min-w-0" style={{ fontFamily: 'var(--brand-heading-font)' }}>
          {org.name} — Admin
        </span>
        <div className="flex items-center gap-1 shrink-0">
        {/* Game night is one tap from any admin page on a phone. */}
        <Link
          href="/admin/courtside"
          aria-current={pathname?.startsWith('/admin/courtside') ? 'page' : undefined}
          className="press inline-flex items-center gap-1 min-h-10 px-3 rounded-full text-sm font-semibold bg-white/15 hover:bg-white/25 aria-[current=page]:bg-white/30"
        >
          <InlineIcon icon={Timer} alone />Courtside
        </Link>
        <button
          // Hidden on phones, where the tab bar's Admin button opens the menu.
          data-top-mobile-nav=""
          onClick={() => setMobileOpen(true)}
          className="press inline-flex items-center justify-center min-h-11 min-w-11 rounded opacity-80 hover:opacity-100"
          aria-label="Open admin menu"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        </div>
      </div>

      <Overlay
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        variant="drawer"
        label="Admin menu"
        className="lg:hidden print:hidden"
        panelClassName="w-64"
        panelStyle={{ backgroundColor: 'var(--brand-secondary)', color: 'white' }}
      >
        <SidebarContent org={org} role={role} onClose={() => setMobileOpen(false)} />
      </Overlay>
    </>
  )
}
