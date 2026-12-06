import { safeRelativePath } from '@/lib/safe-redirect'

/**
 * The address a custom menu link is saved with, or null when it isn't one.
 * A web address (http/https), or a path on the club's own site ("/rally-point"):
 * a path follows whichever address the player opened the club on, so they stay
 * signed in (sign-ins are kept per address). A full address on the site the
 * admin is saving from is stored as its path for the same reason.
 */
export function navLinkUrl(value: string, ownHost?: string | null): string | null {
  const v = value.trim()
  if (!v || v.length > 2000) return null
  if (v.startsWith('/')) return safeRelativePath(v)
  if (!/^https?:\/\//i.test(v)) return null
  let url: URL
  try { url = new URL(v) } catch { return null }
  if (!url.hostname) return null
  const own = (ownHost ?? '').trim().toLowerCase().replace(/\.$/, '')
  if (own && url.host.toLowerCase() === own) return safeRelativePath(url.pathname + url.search + url.hash) ?? v
  return v
}

export const NAV_LINK_URL_ERROR = 'Enter a web address (https://…) or a page on this site (/rally-point).'
