'use server'

import { cookies, headers } from 'next/headers'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { createRateLimiter, getClientIp } from '@/lib/rate-limit'
import { SIGNUP_COOKIE, madeThisSignup, randomPassword } from '@/lib/email-confirmation'

const limiter = createRateLimiter({ windowMs: 10 * 60_000, max: 20 })

const schema = z.object({
  tokenHash: z.string().min(10).max(200),
  password: z.string().min(8, 'Password must be at least 8 characters').max(72, 'Password must be 72 characters or fewer').optional(),
})

export type ConfirmResult =
  | { status: 'done' }
  | { status: 'password' } // this browser didn't sign up: ask for the password
  | { status: 'expired' }
  | { status: 'reset' } // confirmed, but the password couldn't be saved
  | { status: 'error'; message: string }

/** Confirms a new account's email and signs in (lib/email-confirmation.ts). The emailed token is what proves the caller. */
export async function confirmEmail(input: { tokenHash: string; password?: string }): Promise<ConfirmResult> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) return { status: 'error', message: parsed.error.issues[0]?.message ?? 'Invalid link' }
  if (limiter.check(getClientIp({ headers: await headers() })).limited) {
    return { status: 'error', message: 'Too many attempts. Please wait a few minutes and try again.' }
  }
  const { tokenHash, password } = parsed.data
  const jar = await cookies()
  const cookie = jar.get(SIGNUP_COOKIE)?.value

  if (!password) {
    // Asked before the link is used up, so a "no" can still be answered with a password.
    const id = z.string().uuid().safeParse(cookie?.split('.')[0])
    if (!id.success) return { status: 'password' }
    const { data } = await createServiceRoleClient().auth.admin.getUserById(id.data)
    if (!madeThisSignup(cookie, data?.user)) return { status: 'password' }
  }

  const supabase = await createServerClient()
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'signup' })
  if (error || !data.user) return { status: 'expired' }

  // From here the address is confirmed, so the password must be the one its owner chose.
  if (password) {
    const { error: saveError } = await supabase.auth.updateUser({ password })
    // "Same as the old one" means it already is.
    if (saveError && (saveError as { code?: string }).code !== 'same_password') return lockOut()
  } else if (!madeThisSignup(cookie, data.user)) {
    return lockOut() // someone signed up again with this address a moment ago
  }

  jar.delete(SIGNUP_COOKIE)
  return { status: 'done' }

  async function lockOut(): Promise<ConfirmResult> {
    await createServiceRoleClient().auth.admin.updateUserById(data.user!.id, { password: randomPassword() })
    await supabase.auth.signOut({ scope: 'local' })
    return { status: 'reset' }
  }
}
