/**
 * POST { code, preview?: true } — the other end of the sign-in handoff (lib/rally-handoff.ts).
 *   preview → { name: "Sam L." } so the game can ask "Continue as Sam L.?" before anything happens (nothing is spent).
 *   redeem  → signs THIS browser in with a new session of its own: a magic-link token made here and verified at once
 *             with this browser's cookies (the code works once). Two-factor still applies: an account with it lands
 *             signed in but owing the code, and the game offers "Enter code".
 * A bad, used or expired code → 410. JSON only.
 */
import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/rally-request'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { createRateLimiter, getClientIp } from '@/lib/rate-limit'
import { createNonceLedger, handoffSecret, readHandoff } from '@/lib/rally-handoff'
import { leaderboardName } from '@/lib/rally-point'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'private, no-store' }
const perIp = createRateLimiter({ windowMs: 60_000, max: 20 })
const ledger = createNonceLedger()
const gone = () => NextResponse.json({ error: 'That sign-in link has expired. Sign in here instead.' }, { status: 410, headers: NO_STORE })

export async function POST(req: NextRequest) {
  const parsed = await readJson(req, 2_000)
  if (!parsed.ok) return NextResponse.json({ error: 'Bad request' }, { status: parsed.status, headers: NO_STORE })
  if (perIp.check(getClientIp(req)).limited) return NextResponse.json({ error: 'Too many tries' }, { status: 429, headers: NO_STORE })
  const secret = handoffSecret()
  if (!secret) return NextResponse.json({ error: 'Unavailable' }, { status: 503, headers: NO_STORE })
  const body = parsed.body as { code?: unknown; preview?: unknown } | null
  const h = readHandoff(body?.code, req.headers.get('host') ?? '', secret)
  if (!h) return gone()

  const db = createServiceRoleClient()
  if (body?.preview === true) {
    const { data: profile } = await db.from('profiles').select('full_name').eq('id', h.userId).maybeSingle()
    return NextResponse.json({ name: leaderboardName(profile?.full_name) }, { headers: NO_STORE })
  }

  if (!ledger.spend(h.nonce, h.exp)) return gone()
  const supabase = await createServerClient()
  const { data: { user: here } } = await supabase.auth.getUser()
  if (here?.id === h.userId) return NextResponse.json({ ok: true }, { headers: NO_STORE }) // already signed in as them

  const { data: found } = await db.auth.admin.getUserById(h.userId)
  const who = found?.user
  const email = who?.email
  if (!who || !email || (who.banned_until && new Date(who.banned_until) > new Date())) return gone()
  const { data: link, error: linkError } = await db.auth.admin.generateLink({ type: 'magiclink', email })
  const tokenHash = link?.properties?.hashed_token
  if (linkError || !tokenHash || link.user?.id !== h.userId) return NextResponse.json({ error: "Couldn't sign you in. Try again." }, { status: 502, headers: NO_STORE })
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' })
  if (error) return NextResponse.json({ error: "Couldn't sign you in. Try again." }, { status: 502, headers: NO_STORE })
  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}
