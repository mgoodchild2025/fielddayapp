/**
 * Pages that need a club (the proxy's `x-org-id`). On a host where no club
 * resolves — the fielddayapp.ca apex, the app. domain — the proxy answers
 * these with a 404 at the edge, because the page would otherwise reach
 * `getCurrentOrg` and throw ("No org context"), emailing a server error for
 * every crawler or stray link. Tested in org-only-paths.test.ts: every
 * top-level page under app/(org) is either here or in ORG_OPTIONAL_PATHS.
 * An entry ending in "/" matches by prefix only (so /register itself stays).
 */
export const ORG_ONLY_PREFIXES = [
  '/admin', '/dashboard', '/my-events', '/my-teams', '/profile', '/shop',
  '/reconsent', '/reaccept', '/share', '/events', '/teams', '/players', '/champions', '/gallery',
  '/games', '/schedule', '/standings', '/checkin', '/goodbye', '/invite',
  '/join', '/organizer-invite', '/score', '/scorekeeper-invite', '/scorekeeping', '/sub-invite', '/unsubscribe', '/wrapped', '/register/', '/door', '/api/door', '/api/jerseys',
] as const

/** Pages under app/(org) that work without a club (sign-in and friends). */
export const ORG_OPTIONAL_PATHS = ['/login', '/register', '/reset-password', '/confirm-email', '/choose-org'] as const

export function isOrgOnlyPath(pathname: string): boolean {
  return ORG_ONLY_PREFIXES.some((prefix) =>
    prefix.endsWith('/') ? pathname.startsWith(prefix) : pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}
