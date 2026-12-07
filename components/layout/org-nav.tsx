import Link from 'next/link'
import { NavLinkIcon } from '@/components/layout/nav-link-icon'
import { Radio } from 'lucide-react'
import Image from 'next/image'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { NavUserMenu } from './nav-user-menu'
import { MobileNav } from './mobile-nav'
import { NotificationBell } from './notification-bell'
import { CartNavIcon } from '@/components/shop/cart-nav-icon'
import { getCurrentLiveStream } from '@/actions/live'
import { canAccess } from '@/lib/features'
import type { OrgContext } from '@/lib/tenant'
import type { NavLink } from '@/actions/nav-links'
import { canOptimizeImage } from '@/lib/image-src'
import { getOrgBrandingCached } from '@/lib/org-cache'
import { safeHttpUrl } from '@/lib/safe-url'

interface OrgNavProps {
  org: OrgContext
  logoUrl: string | null
}

export async function OrgNav({ org, logoUrl }: OrgNavProps) {
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createServiceRoleClient() as any

  let userName: string | null = null
  let isAdmin = false
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let unreadNotifications: { id: string; type: string | null; title: string; body: string | null; created_at: string; data: any }[] = []

  const [navLinksResult, sectionLayoutResult, featMediaGallery, featMerchandiseShop, featCustomNavLinks, medalsCountResult, liveStream, branding, ...userResults] = await Promise.all([
    db.from('org_nav_links')
      .select('id, label, link_type, url, open_in_new_tab, sort_order, icon')
      .eq('organization_id', org.id)
      .order('sort_order', { ascending: true }),
    db.from('org_site_content')
      .select('content')
      .eq('organization_id', org.id)
      .eq('section_key', 'section_layout')
      .maybeSingle(),
    canAccess(org.id, 'media_gallery'),
    canAccess(org.id, 'merchandise_shop'),
    canAccess(org.id, 'custom_nav_links'),
    // Champions link shows only once the org has crowned someone (Gallery
    // pattern) — an existence check, not a count of every medal.
    db.from('medals').select('id').eq('organization_id', org.id).limit(1),
    // Current live stream (if any) → "Live now" banner. In the batch, not after it.
    getCurrentLiveStream(org.id),
    // Contact email for the drawer's "Contact <org>" (cached per org).
    getOrgBrandingCached(org.id),
    ...(user ? [
      db.from('profiles').select('full_name').eq('id', user.id).single(),
      db.from('org_members').select('role').eq('organization_id', org.id).eq('user_id', user.id).single(),
      db.from('notifications').select('id, type, title, body, created_at, data')
        .eq('organization_id', org.id)
        .eq('user_id', user.id)
        .eq('read', false)
        .order('created_at', { ascending: false })
        .limit(20),
    ] : []),
  ])

  const showChampions = ((medalsCountResult as { data: unknown[] | null }).data?.length ?? 0) > 0

  // Only show custom links if the plan includes custom_nav_links
  const allCustomLinks: NavLink[] = (navLinksResult.data ?? []) as NavLink[]
  const customLinks: NavLink[] = featCustomNavLinks ? allCustomLinks : []

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sectionItems: { key: string; visible: boolean }[] = (sectionLayoutResult?.data as any)?.content?.sections ?? []
  const photosSection = sectionItems.find((s) => s.key === 'photos')
  // Gallery shows only when the feature is on the plan AND the section is not hidden in site settings
  const showGallery = featMediaGallery && (photosSection ? photosSection.visible : true)
  const showShop = featMerchandiseShop

  if (user && userResults.length === 3) {
    const [{ data: profile }, { data: member }, { data: notifs }] = userResults as [
      { data: { full_name: string } | null },
      { data: { role: string } | null },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { data: any[] | null },
    ]
    userName = profile?.full_name ?? user.email ?? null
    isAdmin = ['org_admin', 'league_admin'].includes(member?.role ?? '')
    unreadNotifications = notifs ?? []
  }

  return (
    <>
      {/* Keyboard / screen-reader shortcut past the nav to the page's
          <main id="main">; invisible until focused. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[1000] focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-gray-900 focus:shadow-lg"
      >
        Skip to content
      </a>
      {/* Above the sticky nav, not inside it: inside, it made the nav taller
          than h-14, so everything sticking at top-14 (event tabs) slid
          under it. It scrolls away with the page instead. */}
      {liveStream && (
        <a
          href={safeHttpUrl(liveStream.url) ?? '#'}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-2 bg-red-600 text-white text-sm font-semibold py-1.5 px-4 hover:bg-red-700 transition-colors"
        >
          <span className="relative flex h-2.5 w-2.5">
            <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-white" />
          </span>
          <Radio className="w-4 h-4 shrink-0" />
          Live now{liveStream.title ? ` — ${liveStream.title}` : ''} · Watch →
        </a>
      )}
    <nav
      className="fd-bar-brand sticky top-0 z-40 border-b border-white/10"
      // view-transition-name: holds still while pages fade (globals.css)
      style={{ color: 'white', viewTransitionName: 'fd-org-nav' }}
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">

        {/* Left: logo (if uploaded) + org name */}
        <Link href="/" className="flex items-center gap-2.5 min-w-0 shrink">
          {logoUrl && (
            <div className="w-8 h-8 rounded-full overflow-hidden shrink-0">
              <Image
                src={logoUrl}
                alt={org.name}
                width={32}
                height={32}
                className="w-full h-full object-contain"
                unoptimized={!canOptimizeImage(logoUrl)}
              />
            </div>
          )}
          <span
            className="text-sm font-bold uppercase tracking-wide opacity-80 hover:opacity-100 transition-opacity truncate"
            style={{ fontFamily: 'var(--brand-heading-font)' }}
          >
            {org.name}
          </span>
        </Link>

        {/* Right: desktop nav + notifications + user menu + hamburger */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden md:flex items-center gap-4 text-sm font-medium flex-wrap">
            {showGallery && (
              <Link href="/gallery" className="opacity-80 hover:opacity-100 transition-opacity">Gallery</Link>
            )}
            {showChampions && (
              <Link href="/champions" className="opacity-80 hover:opacity-100 transition-opacity">Champions</Link>
            )}
            {user && (
              <Link href="/events" className="opacity-80 hover:opacity-100 transition-opacity">Events</Link>
            )}
            {/* Signed in, the shop is in the user menu; visitors can shop too. */}
            {!user && showShop && (
              <Link href="/shop" className="opacity-80 hover:opacity-100 transition-opacity">Shop</Link>
            )}
            {customLinks.map((link) => (
              <a
                key={link.id}
                href={link.url}
                target={link.open_in_new_tab || link.link_type === 'document' ? '_blank' : undefined}
                rel={link.open_in_new_tab || link.link_type === 'document' ? 'noopener noreferrer' : undefined}
                className="inline-flex items-center gap-1.5 opacity-80 hover:opacity-100 transition-opacity"
              >
                <NavLinkIcon link={link} className="w-3.5 h-3.5 shrink-0" />
                {link.label}
              </a>
            ))}
          </div>

          {user ? (
            <>
              <div className="hidden md:flex items-center gap-1">
                {showShop && <CartNavIcon />}
                <NotificationBell initialNotifications={unreadNotifications} />
              </div>
              <div className="hidden md:block">
                <NavUserMenu userName={userName} isAdmin={isAdmin} />
              </div>
            </>
          ) : (
            <div className="hidden md:block">
              <Link
                href="/login"
                className="px-4 py-1.5 rounded-md font-semibold transition-opacity hover:opacity-90 active:opacity-75"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                Sign In
              </Link>
            </div>
          )}

          {user && (
            <div className="md:hidden flex items-center gap-1">
              {showShop && <CartNavIcon />}
              {/* Also serves the phone tab bar's Alerts button; its own button
                  hides wherever the tab bar shows (data-top-mobile-nav). */}
              <div data-top-mobile-nav="" className="contents">
                <NotificationBell initialNotifications={unreadNotifications} tabBar />
              </div>
            </div>
          )}
          <MobileNav userName={userName} userEmail={user?.email ?? null} isAdmin={isAdmin} customLinks={customLinks} showGallery={showGallery} showShop={showShop} showChampions={showChampions} contactEmail={branding?.contact_email ?? null} orgName={org.name} />
        </div>
      </div>
    </nav>
    </>
  )
}
