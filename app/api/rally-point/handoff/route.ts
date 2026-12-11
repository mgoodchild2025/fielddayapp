/**
 * POST {} → { code, exp } — a one-time code that signs another browser on this phone in as you (lib/rally-handoff.ts).
 * The game asks for it while you're signed in (inside the club's home-screen app, say) and puts it on its
 * "Open in browser" link. Fully signed in only: a session still owing its two-factor code gets nothing (getUser is gated).
 * JSON + same-site only, so another site can't mint one with your cookies.
 */
import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/rally-request'
import { createServerClient } from '@/lib/supabase/server'
import { createRateLimiter } from '@/lib/rate-limit'
import { handoffSecret, makeHandoff } from '@/lib/rally-handoff'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'private, no-store' }
const perUser = createRateLimiter({ windowMs: 60_000, max: 12 })

export async function POST(req: NextRequest) {
  const parsed = await readJson(req, 1_000)
  if (!parsed.ok) return NextResponse.json({ error: 'Bad request' }, { status: parsed.status, headers: NO_STORE })
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return NextResponse.json({ error: 'Not allowed' }, { status: 403, headers: NO_STORE })
  const secret = handoffSecret()
  if (!secret) return NextResponse.json({ error: 'Unavailable' }, { status: 503, headers: NO_STORE })
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in first' }, { status: 401, headers: NO_STORE })
  if (perUser.check(user.id).limited) return NextResponse.json({ error: 'Too many' }, { status: 429, headers: NO_STORE })
  const code = makeHandoff(user.id, req.headers.get('host') ?? '', secret)
  return NextResponse.json({ code }, { headers: NO_STORE })
}
