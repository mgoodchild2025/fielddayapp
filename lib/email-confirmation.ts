import { createHash, randomBytes } from 'crypto'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { safeRelativePath } from '@/lib/safe-redirect'

/**
 * Confirming a new account's email (/confirm-email).
 *
 * Anyone can type anyone's address into a sign-up form, so when the link is
 * opened the password on the account may not be one its owner chose. (Supabase
 * also keeps the FIRST password when an unconfirmed address signs up again.)
 * So the password is settled at the moment the email is proven:
 *  - in the browser that signed up last, one tap: it holds a key that was
 *    stored on the account together with that sign-up's password;
 *  - anywhere else, the person types the password the account will have.
 * Never email Supabase's own `action_link`: it confirms on open, as it is.
 */
export const SIGNUP_COOKIE = 'fd_signup'
/** Longer than any link lives, so the link is what expires. */
export const SIGNUP_COOKIE_AGE = 7 * 24 * 60 * 60

const hash = (key: string) => createHash('sha256').update(key).digest('hex')
export const randomPassword = () => randomBytes(32).toString('base64url')

/** Whether this browser (its cookie) made the sign-up whose password the account has now. */
export function madeThisSignup(cookie: string | undefined, user: Pick<User, 'id' | 'app_metadata'> | null | undefined): boolean {
  const [id, key, ...rest] = (cookie ?? '').split('.')
  if (!id || !key || rest.length || !user || user.id !== id) return false
  const stored = user.app_metadata?.signup_key
  return typeof stored === 'string' && stored === hash(key)
}

/** Where to go after confirming: what was stored at sign-up when it's one of our sites, else the site asked on. */
export function confirmTarget(stored: unknown, origin: string, platformDomain: string): { origin: string; next: string } {
  try {
    const u = new URL(String(stored ?? ''))
    const next = safeRelativePath(u.pathname + u.search) ?? '/dashboard'
    const ours = u.origin === origin || (u.protocol === 'https:' && !u.port && u.hostname.endsWith(`.${platformDomain}`))
    return ours ? { origin: u.origin, next } : { origin, next }
  } catch {
    return { origin, next: '/dashboard' }
  }
}

type Issued = { error: string; user?: undefined } | { error: null; user: User; confirmUrl: string; cookie: string }

/**
 * Creates the unconfirmed account (or takes over an unconfirmed one: nobody has
 * proven that address yet) with THIS password, and makes its link. The caller
 * emails `confirmUrl` and sets `cookie`.
 */
export async function issueConfirmation(
  service: Pick<SupabaseClient, 'auth'>,
  input: { email: string; password: string; origin: string; platformDomain: string; fullName?: string; next?: string },
): Promise<Issued> {
  const { email, password } = input
  const data = input.next === undefined ? undefined : { full_name: input.fullName ?? '', redirect_destination: `${input.origin}${input.next}` }
  const link = () => service.auth.admin.generateLink({ type: 'signup', email, password, options: { data } })

  // Refused here when the address is already confirmed, before anything changes.
  const first = await link()
  if (first.error || !first.data?.user) return { error: first.error?.message ?? 'Sign-up failed' }
  const id = first.data.user.id

  // The password and this browser's key change together, in one write.
  const key = randomBytes(32).toString('base64url')
  const saved = await service.auth.admin.updateUserById(id, { password, app_metadata: { signup_key: hash(key) } })
  if (saved.error) return { error: saved.error.message }

  // Changing a password cancels the links made before it, so the one we send is made last.
  const last = await link()
  if (last.error || !last.data?.user || !last.data.properties?.hashed_token) {
    // Confirmed in between: don't leave a password its owner didn't choose.
    await service.auth.admin.updateUserById(id, { password: randomPassword() })
    return { error: last.error?.message ?? 'Sign-up failed' }
  }
  const user = last.data.user
  const to = confirmTarget(user.user_metadata?.redirect_destination, input.origin, input.platformDomain)
  const query = new URLSearchParams({ token_hash: last.data.properties.hashed_token, u: id, next: to.next })
  return { error: null, user, confirmUrl: `${to.origin}/confirm-email?${query}`, cookie: `${id}.${key}` }
}
