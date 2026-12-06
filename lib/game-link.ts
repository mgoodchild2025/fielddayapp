/**
 * Is this link the club's own copy of the KABOOM game (`/rally-point` on this site)?
 * In the club's home-screen app a link set to open in a new tab leaves the app for a browser view that has its own
 * sign-ins (on iPhones, Safari's), so the game showed players as signed out. PwaRegistrar opens such links in place
 * instead, where they're already signed in; from there the game's "Open in browser" carries the sign-in itself.
 */
export function isOwnGameLink(href: string | null | undefined, origin: string): boolean {
  if (!href) return false
  let url: URL
  try { url = new URL(href, origin) } catch { return false }
  return url.origin === origin && /^\/rally-point(?:\/|$)/.test(url.pathname)
}
