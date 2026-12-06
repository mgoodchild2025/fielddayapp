import { createHmac, randomBytes, timingSafeEqual } from 'crypto'

/**
 * Rally Point sign-in handoff: carries a Fieldday sign-in from one browser context into another on the same site.
 * A phone keeps sign-ins per context: the club's home-screen app, Safari, and a game installed from Safari are each
 * signed in separately. The game, open where you're signed in, asks for a code (`POST /api/rally-point/handoff`) and
 * puts it in the "Open in browser" link's fragment (`/rally-point#h=<code>`). The game opened there shows
 * "Continue as Sam L.?" (preview) and, on the tap, the server signs that browser in with a NEW session of its own
 * (`/handoff/redeem`). It never copies the original session.
 *
 * The code is signed, not stored: `v1.<payload>.<sig>`, where payload = base64url(JSON {u, h, e, n}) = user id, site
 * host, expiry (ms) and a random nonce. Valid for HANDOFF_TTL_MS, on the site it was made on only. The redeem route
 * remembers used nonces until they expire, so each code works once.
 */
export const HANDOFF_TTL_MS = 5 * 60_000

export type Handoff = { userId: string; host: string; exp: number; nonce: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The signing key: derived from the service-role key and labelled, so it's never the same secret used elsewhere. Null if there's no key. */
export function handoffSecret(env: Record<string, string | undefined> = process.env): Buffer | null {
  const base = env.SUPABASE_SERVICE_ROLE_KEY
  if (!base) return null
  return createHmac('sha256', base).update('rally-point-handoff/v1').digest()
}

const sign = (payload: string, secret: Buffer) => createHmac('sha256', secret).update(payload).digest('base64url')

/** Lower-cased host without a trailing dot, so `Kaboom.FielddayApp.ca.` and `kaboom.fielddayapp.ca` are the same site. */
export const normalHost = (host: string | null | undefined) => (host ?? '').trim().toLowerCase().replace(/\.$/, '')

export function makeHandoff(userId: string, host: string, secret: Buffer, now = Date.now(), nonce = randomBytes(12).toString('base64url')): string {
  const payload = Buffer.from(JSON.stringify({ u: userId, h: normalHost(host), e: now + HANDOFF_TTL_MS, n: nonce })).toString('base64url')
  return `v1.${payload}.${sign(payload, secret)}`
}

/** The handoff in a code, or null when the code is malformed, forged, expired or from another site. */
export function readHandoff(code: unknown, host: string, secret: Buffer, now = Date.now()): Handoff | null {
  if (typeof code !== 'string' || code.length > 400) return null
  const parts = code.split('.')
  if (parts.length !== 3 || parts[0] !== 'v1') return null
  const [, payload, sig] = parts
  const want = Buffer.from(sign(payload, secret))
  const got = Buffer.from(sig)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null
  let p: { u?: unknown; h?: unknown; e?: unknown; n?: unknown }
  try { p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) } catch { return null }
  if (typeof p.u !== 'string' || !UUID.test(p.u)) return null
  if (typeof p.h !== 'string' || p.h !== normalHost(host) || !p.h) return null
  if (typeof p.e !== 'number' || !Number.isFinite(p.e) || p.e <= now || p.e > now + HANDOFF_TTL_MS) return null
  if (typeof p.n !== 'string' || !/^[A-Za-z0-9_-]{8,40}$/.test(p.n)) return null
  return { userId: p.u, host: p.h, exp: p.e, nonce: p.n }
}

/** Nonces already redeemed, kept until their code would have expired anyway. One app instance, as the relay assumes. */
export function createNonceLedger() {
  const used = new Map<string, number>()
  return {
    /** True the first time a nonce is spent, false after. */
    spend(nonce: string, exp: number, now = Date.now()): boolean {
      for (const [k, e] of used) if (e <= now) used.delete(k)
      if (used.has(nonce)) return false
      used.set(nonce, exp)
      return true
    },
    size: () => used.size,
  }
}
