/**
 * KABOOM ranked play (migration 223).
 *   POST { matchId, team, action: 'start' }   — a ranked 1 v 1 began (each player says so; team in the host's frame)
 *   POST { matchId, action: 'forfeit' }       — the other player left: the one who stayed claims the win
 *     → { result, change, rating }   change = your rating change once the match is rated (null otherwise)
 * The match still counts the usual way when both players finish it (/api/rally-point/report with ranked: true).
 */
import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/rally-request'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { createRateLimiter } from '@/lib/rate-limit'
import { isUuid, ratingChangeFor } from '@/lib/rally-point'
import { loadRating } from '@/lib/rally-ranked-load'

export const dynamic = 'force-dynamic'
const limiter = createRateLimiter({ windowMs: 60 * 60_000, max: 60 })
const NO_STORE = { 'Cache-Control': 'private, no-store' }

export async function POST(req: NextRequest) {
  const parsed = await readJson(req, 4_000)
  if (!parsed.ok) return NextResponse.json({ error: 'Bad request' }, { status: parsed.status })
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in first' }, { status: 401 })
  if (limiter.check(user.id).limited) return NextResponse.json({ error: 'Too many matches' }, { status: 429 })
  const b = parsed.body as Record<string, unknown> | null
  if (!b || !isUuid(b.matchId)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const db = createServiceRoleClient()
  if (b.action === 'start') {
    if (b.team !== 0 && b.team !== 1) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
    const { data, error } = await db.rpc('rally_point_ranked_start', { p_match: b.matchId, p_user: user.id, p_team: b.team })
    if (error) return NextResponse.json({ error: 'Couldn’t start the match' }, { status: 500 })
    return NextResponse.json({ result: data }, { headers: NO_STORE })
  }
  if (b.action === 'forfeit') {
    const { data, error } = await db.rpc('rally_point_forfeit', { p_match: b.matchId, p_user: user.id })
    if (error) return NextResponse.json({ error: 'Couldn’t save the match' }, { status: 500 })
    const change = ratingChangeFor(data, user.id)
    const result = typeof data === 'string' ? data : change != null ? 'won' : 'capped'
    return NextResponse.json({ result, change, rating: await loadRating(db, user.id) }, { headers: NO_STORE })
  }
  return NextResponse.json({ error: 'Bad request' }, { status: 400 })
}
