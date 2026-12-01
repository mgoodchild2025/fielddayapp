/**
 * POST { matchId, mode, team, final, stats } — a signed-in player's report of an online Rally Point match they just
 * finished. The match counts toward records only once a player on the OTHER team reports the same final score
 * (rally_point_report in migration 216), so one person can't post wins for themselves.
 *   → { result: 'confirmed' | 'pending' | 'disputed' | 'duplicate' | 'mismatch' | 'stale', record }
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { createRateLimiter } from '@/lib/rate-limit'
import { cleanFinal, cleanStats, isUuid } from '@/lib/rally-point'
import type { Json } from '@/types/database'

export const dynamic = 'force-dynamic'
const reportLimiter = createRateLimiter({ windowMs: 60 * 60_000, max: 30 })

export async function POST(req: NextRequest) {
  if (!req.headers.get('content-type')?.includes('application/json')) return NextResponse.json({ error: 'Bad request' }, { status: 415 })
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in first' }, { status: 401 })
  if (reportLimiter.check(user.id).limited) return NextResponse.json({ error: 'Too many matches' }, { status: 429 })
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const final = cleanFinal(b?.final)
  if (!b || !isUuid(b.matchId) || (b.mode !== '1v1' && b.mode !== '2v2') || (b.team !== 0 && b.team !== 1) || !final) {
    return NextResponse.json({ error: 'Bad report' }, { status: 400 })
  }
  const db = createServiceRoleClient()
  const { data: result, error } = await db.rpc('rally_point_report', {
    p_match: b.matchId as string, p_mode: b.mode, p_user: user.id, p_team: b.team, p_final: final, p_stats: cleanStats(b.stats) as unknown as Json,
  })
  if (error) return NextResponse.json({ error: 'Couldn’t save the match' }, { status: 500 })
  const { data: record } = await db.from('rally_point_records').select('matches, wins, losses, aces, kills, blocks, perfects').eq('user_id', user.id).maybeSingle()
  return NextResponse.json({ result, record }, { headers: { 'Cache-Control': 'private, no-store' } })
}
