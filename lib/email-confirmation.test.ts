import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * A stand-in for Supabase Auth with the rules that matter here (read from its source, v2.200): signing up again with an
 * unconfirmed address KEEPS the first password; changing a password cancels every link made before it; a confirmed
 * address can't sign up again.
 */
type U = { id: string; email: string; password: string; confirmed: boolean; token: string | null; app_metadata: Record<string, unknown>; user_metadata: Record<string, unknown> }
let users: U[] = []
let n = 0
let session: string | null = null
let saveFails = false
let onVerify: (() => Promise<void>) | null = null
const uuid = (i: number) => `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`
const view = (u: U) => ({ ...u, app_metadata: { ...u.app_metadata } })
const auth = {
  admin: {
    generateLink: async ({ email, password, options }: { email: string; password: string; options: { data?: object } }) => {
      let u = users.find((x) => x.email === email)
      if (u?.confirmed) return { data: { user: null, properties: null }, error: { message: 'already been registered' } }
      if (!u) users.push((u = { id: uuid(++n), email, password, confirmed: false, token: null, app_metadata: {}, user_metadata: {} }))
      Object.assign(u.user_metadata, options.data)
      u.token = `token-hash-${++n}`
      return { data: { user: view(u), properties: { hashed_token: u.token } }, error: null }
    },
    updateUserById: async (id: string, c: { password?: string; app_metadata?: object }) => {
      const u = users.find((x) => x.id === id)!
      if (c.password) { u.password = c.password; u.token = null }
      Object.assign(u.app_metadata, c.app_metadata)
      return { data: { user: view(u) }, error: null }
    },
    getUserById: async (id: string) => { const u = users.find((x) => x.id === id); return { data: { user: u ? view(u) : null }, error: null } },
  },
  verifyOtp: async ({ token_hash }: { token_hash: string }) => {
    if (onVerify) { const f = onVerify; onVerify = null; await f() }
    const u = users.find((x) => x.token === token_hash)
    if (!u) return { data: { user: null }, error: { code: 'otp_expired' } }
    u.token = null; u.confirmed = true; session = u.id
    return { data: { user: view(u) }, error: null }
  },
  updateUser: async ({ password }: { password: string }) => {
    if (saveFails) return { error: { code: 'weak_password' } }
    const u = users.find((x) => x.id === session)!
    if (u.password === password) return { error: { code: 'same_password' } }
    u.password = password
    return { error: null }
  },
  signOut: async () => { session = null },
}
let jar: Record<string, string> = {}
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'cf-connecting-ip': String(Math.random()) }),
  cookies: async () => ({ get: (k: string) => (jar[k] ? { value: jar[k] } : undefined), delete: (k: string) => { delete jar[k] } }),
}))
vi.mock('@/lib/supabase/server', () => ({ createServerClient: async () => ({ auth }) }))
vi.mock('@/lib/supabase/service', () => ({ createServiceRoleClient: () => ({ auth }) }))

const { issueConfirmation, confirmTarget, SIGNUP_COOKIE } = await import('./email-confirmation')
const { confirmEmail } = await import('../actions/confirm-email')

const signUp = async (password: string, next = '/dashboard') => {
  const r = await issueConfirmation({ auth } as never, { email: 'sam@example.com', password, fullName: 'Sam', origin: 'https://club.fielddayapp.ca', next, platformDomain: 'fielddayapp.ca' })
  if (r.error !== null) throw new Error(r.error)
  return { cookie: r.cookie, url: new URL(r.confirmUrl), tokenHash: new URL(r.confirmUrl).searchParams.get('token_hash')! }
}
const signsIn = (password: string) => users.some((u) => u.confirmed && u.password === password)

beforeEach(() => { users = []; jar = {}; session = null; saveFails = false; onVerify = null })

describe('confirming a new account', () => {
  it('is one tap in the browser that signed up', async () => {
    const mine = await signUp('my password', '/register/fall?session=2')
    expect(mine.url.origin + mine.url.pathname).toBe('https://club.fielddayapp.ca/confirm-email')
    expect(mine.url.searchParams.get('next')).toBe('/register/fall?session=2')
    jar[SIGNUP_COOKIE] = mine.cookie
    expect(await confirmEmail({ tokenHash: mine.tokenHash })).toEqual({ status: 'done' })
    expect(signsIn('my password')).toBe(true)
    expect(jar).toEqual({})
  })
  it('asks any other browser for the password, without using up the link', async () => {
    const mine = await signUp('my password')
    expect(await confirmEmail({ tokenHash: mine.tokenHash })).toEqual({ status: 'password' })
    expect(await confirmEmail({ tokenHash: mine.tokenHash, password: 'my password' })).toEqual({ status: 'done' })
    expect(signsIn('my password')).toBe(true)
  })
  it('replaces a password a stranger chose', async () => {
    const theirs = await signUp('strangers password')
    expect(await confirmEmail({ tokenHash: theirs.tokenHash, password: 'my password' })).toEqual({ status: 'done' })
    expect(signsIn('strangers password')).toBe(false)
    expect(signsIn('my password')).toBe(true)
  })
  it('keeps your password when a stranger signed up with your address first', async () => {
    const theirs = await signUp('strangers password')
    const mine = await signUp('my password')
    expect(await confirmEmail({ tokenHash: theirs.tokenHash, password: 'x'.repeat(8) })).toEqual({ status: 'expired' })
    jar[SIGNUP_COOKIE] = mine.cookie
    expect(await confirmEmail({ tokenHash: mine.tokenHash })).toEqual({ status: 'done' })
    expect(signsIn('my password')).toBe(true)
  })
  it('won’t take one tap once a stranger has signed up after you', async () => {
    const mine = await signUp('my password')
    const theirs = await signUp('strangers password')
    jar[SIGNUP_COOKIE] = mine.cookie
    expect(await confirmEmail({ tokenHash: theirs.tokenHash })).toEqual({ status: 'password' })
    expect(await confirmEmail({ tokenHash: theirs.tokenHash, password: 'my password' })).toEqual({ status: 'done' })
    expect(signsIn('strangers password')).toBe(false)
  })
  it('locks the account when the password changed during the tap', async () => {
    const mine = await signUp('my password')
    jar[SIGNUP_COOKIE] = mine.cookie
    onVerify = async () => { await signUp('strangers password'); users[0].token = mine.tokenHash }
    expect(await confirmEmail({ tokenHash: mine.tokenHash })).toEqual({ status: 'reset' })
    expect(signsIn('strangers password')).toBe(false)
    expect(session).toBeNull()
  })
  it('never leaves the old password when the new one can’t be saved', async () => {
    const theirs = await signUp('strangers password')
    saveFails = true
    expect(await confirmEmail({ tokenHash: theirs.tokenHash, password: 'my password' })).toEqual({ status: 'reset' })
    expect(signsIn('strangers password')).toBe(false)
  })
  it('refuses a used link, a short password, and signing up over a confirmed account', async () => {
    const mine = await signUp('my password')
    expect((await confirmEmail({ tokenHash: mine.tokenHash, password: 'short' })).status).toBe('error')
    await confirmEmail({ tokenHash: mine.tokenHash, password: 'my password' })
    expect(await confirmEmail({ tokenHash: mine.tokenHash, password: 'another one' })).toEqual({ status: 'expired' })
    await expect(signUp('strangers password')).rejects.toThrow('already been registered')
    expect(signsIn('my password')).toBe(true)
  })
})

describe('where a confirmed player lands', () => {
  const to = (stored: unknown) => confirmTarget(stored, 'https://app.fielddayapp.ca', 'fielddayapp.ca')
  it('goes back to the club site they signed up on', () => {
    expect(to('https://club.fielddayapp.ca/events/fall?tab=media')).toEqual({ origin: 'https://club.fielddayapp.ca', next: '/events/fall?tab=media' })
  })
  it('never sends the link to another site', () => {
    for (const bad of ['https://evil.com/x', 'https://fielddayapp.ca.evil.com/', 'http://club.fielddayapp.ca/', 'https://club.fielddayapp.ca:8443/', 'javascript:alert(1)', '', undefined, {}]) {
      expect(to(bad).origin).toBe('https://app.fielddayapp.ca')
    }
  })
})
