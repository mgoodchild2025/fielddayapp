/**
 * POST { matchId, mode, team, final, stats, ranked? } — a signed-in player's report of an online Rally Point match they just
 * finished. The match counts toward records only once a player on the OTHER team reports the same final score
 * (rally_point_report in migration 216), so one person can't post wins for themselves.
 *   → { result: 'confirmed' | 'pending' | 'disputed' | 'duplicate' | 'mismatch' | 'stale', record, rating?, change? }
 * ranked: true (1 v 1 from the ranked queue, migration 223) marks the report ranked; once both players' ranked reports
 * agree, rally_point_rate moves both ratings (rating = yours now, change = how far it moved, null until then).
 */
import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/rally-request'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { createRateLimiter } from '@/lib/rate-limit'
import { cleanFinal, cleanStats, isUuid, ratingChangeFor } from '@/lib/rally-point'
import { loadRating } from '@/lib/rally-ranked-load'
import type { Json } from '@/types/database'

export const dynamic = 'force-dynamic'
const reportLimiter = createRateLimiter({ windowMs: 60 * 60_000, max: 30 })

export async function POST(req: NextRequest) {
  const parsed = await readJson(req, 16_000)
  if (!parsed.ok) return NextResponse.json({ error: 'Bad request' }, { status: parsed.status })
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in first' }, { status: 401 })
  if (reportLimiter.check(user.id).limited) return NextResponse.json({ error: 'Too many matches' }, { status: 429 })
  const b = parsed.body as Record<string, unknown> | null
  const final = cleanFinal(b?.final)
  if (!b || !isUuid(b.matchId) || (b.mode !== '1v1' && b.mode !== '2v2') || (b.team !== 0 && b.team !== 1) || !final) {
    return NextResponse.json({ error: 'Bad report' }, { status: 400 })
  }
  const db = createServiceRoleClient()
  const { data: result, error } = await db.rpc('rally_point_report', {
    p_match: b.matchId as string, p_mode: b.mode, p_user: user.id, p_team: b.team, p_final: final, p_stats: cleanStats(b.stats) as unknown as Json,
  })
  if (error) return NextResponse.json({ error: 'Couldn’t save the match' }, { status: 500 })
  let rated: { rating?: Awaited<ReturnType<typeof loadRating>>; change?: number | null } = {}
  if (b.ranked === true && b.mode === '1v1' && result !== 'mismatch' && result !== 'stale') {
    // (after the report exists: the other player's report may already be in, so try to rate it now; it's safe to repeat)
    await db.from('rally_point_reports').update({ ranked: true }).eq('match_id', b.matchId as string).eq('user_id', user.id)
    const { data: change } = await db.rpc('rally_point_rate', { p_match: b.matchId as string })
    rated = { change: ratingChangeFor(change, user.id), rating: await loadRating(db, user.id) }
  }
  const { data: record } = await db.from('rally_point_records').select('matches, wins, losses, aces, kills, blocks, perfects').eq('user_id', user.id).maybeSingle()
  return NextResponse.json({ result, record, ...rated }, { headers: { 'Cache-Control': 'private, no-store' } })
}
