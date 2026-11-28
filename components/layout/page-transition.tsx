'use client'

import { ViewTransition } from 'react'
import { usePathname } from 'next/navigation'

/**
 * A quick fade between pages (the old page fades out, the new one fades in and
 * rises a few pixels), via the browser's View Transitions API. Browsers
 * without it just swap pages as before.
 *
 * Keyed by pathname, so ONLY a move to another page animates: a refresh after
 * a server action, a ?tab= switch or a live update keeps the key and does
 * nothing (`default="none"`). Mounted from the (public) and (player)
 * templates. The org nav and the tab bar carry their own view-transition
 * names (globals.css) so they hold still above the fading page.
 */
export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  return (
    <ViewTransition key={pathname} enter="fd-page-in" exit="fd-page-out" default="none">
      {children}
    </ViewTransition>
  )
}
